const { fetchJsonWithTimeout } = require("../lib/http");
const { canonicalText, toNumber, toRange, tokenize } = require("../lib/text");

const FDC_DATA_TYPES = ["Survey (FNDDS)", "Foundation", "SR Legacy"];
const REQUIRED_MATCHED_GRAM_RATIO = 0.9;
const NUTRIENT_KEYS = {
  calories: ["Energy", "Energy (Atwater General Factors)", "Energy (Atwater Specific Factors)"],
  protein: ["Protein"],
  carbs: ["Carbohydrate, by difference"],
  fat: ["Total lipid (fat)"],
  fiber: ["Fiber, total dietary"],
};

async function resolveWithUsdaFdc(analysis, payload, context, opts = {}) {
  if (!context.config.fdcApiKey) return null;
  if (!["visible_food", "menu_item", "meal_estimate"].includes(analysis.analysisMode)) return null;
  const strict = opts.strict !== false;
  const minScore = strict ? 3 : 1;
  const minGramRatio = strict ? REQUIRED_MATCHED_GRAM_RATIO : 0.45;

  const components = componentCandidates(analysis);
  if (!components.length) return null;

  const matched = [];
  for (const component of components.slice(0, 8)) {
    const food = await findBestFdcFood(component, context, minScore);
    if (food) {
      const per100 = nutritionFromFdcFood(food);
      if (per100) matched.push({ component, food, per100 });
    }
  }

  const usable = matched.filter((entry) => entry.per100 && entry.component.portionGrams > 0);
  const totalGrams = components.reduce((sum, component) => sum + Math.max(0, component.portionGrams), 0);
  const matchedGrams = usable.reduce((sum, entry) => sum + entry.component.portionGrams, 0);
  if (!usable.length || (totalGrams > 0 && matchedGrams / totalGrams < minGramRatio)) return null;

  const totals = usable.reduce(
    (acc, entry) => addScaled(acc, entry.per100, entry.component.portionGrams),
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 },
  );
  const calories = Math.round(totals.calories);

  return {
    ...analysis,
    source: `${analysis.source}+usda-fdc`,
    confidence: Math.min(0.84, Math.max(analysis.confidence, 0.58 + usable.length * 0.05)),
    nutritionSource: "usda_fdc",
    resolutionStatus: "usda_fdc_component_estimate",
    estimatedFallback: false,
    qualityFlags: [
      ...new Set([
        ...(analysis.qualityFlags || []),
        "usda_fdc_component_match",
        "portion_estimate_drives_error",
      ]),
    ],
    calories,
    calorieRange: toRange(null, calories),
    portionGrams: matchedGrams || analysis.portionGrams,
    macros: {
      protein: Math.round(totals.protein),
      carbs: Math.round(totals.carbs),
      fat: Math.round(totals.fat),
      fiber: Math.round(totals.fiber),
    },
    items: usable.map(({ component, food, per100 }) => {
      const nutrients = scaleNutrients(per100, component.portionGrams);
      return {
        name: component.name,
        portionGrams: component.portionGrams,
        calories: Math.round(nutrients.calories),
        protein: Math.round(nutrients.protein),
        carbs: Math.round(nutrients.carbs),
        fat: Math.round(nutrients.fat),
        fiber: Math.round(nutrients.fiber),
        confidence: component.confidence,
        assumptions: [`USDA FDC match ${food.fdcId}: ${food.description}.`],
      };
    }),
    questions: ["Portion size remains the main uncertainty."],
    notes: "Calculated from VLM-estimated components and USDA FoodData Central records.",
    resolvedProduct: {
      provider: "usda_fdc",
      code: usable.map((entry) => entry.food.fdcId).join(","),
      brand: "",
      productName: analysis.label,
      score: usable.length,
    },
  };
}

async function findBestFdcFood(component, context, minScore = 3) {
  if (isLowSpecificityComponent(component.name)) return null;
  const query = searchQueryForComponent(component.name);
  const cacheKey = `fdc:${canonicalText(query)}`;
  const cached = readCache(context.stores.productCache, cacheKey, context.config.cacheTtlMs);
  const foods = cached !== undefined ? cached : await searchFdc(query, context);
  return foods
    .map((food) => ({ food, score: scoreFdcFood(food, component) }))
    .filter((entry) => entry.score >= minScore && nutritionFromFdcFood(entry.food))
    .sort((a, b) => b.score - a.score)[0]?.food || null;
}

function isLowSpecificityComponent(name) {
  const generic = new Set([
    "sauce",
    "dip",
    "dressing",
    "food",
    "meal",
    "item",
    "piece",
    "slice",
    "side",
    "protein",
    "vegetable",
    "vegetables",
    "fruit",
    "grain",
    "grains",
  ]);
  const tokens = tokenize(name);
  return tokens.length > 0 && tokens.every((token) => generic.has(token));
}

function searchQueryForComponent(name) {
  const text = String(name || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(half|slice|slices|piece|pieces|fresh|raw|chopped|diced)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/\bcorn\b/i.test(text)) return "corn";
  if (/\bcherry\s+tomato/i.test(text)) return "tomatoes";
  return text || String(name || "");
}

async function searchFdc(query, context) {
  const url = new URL(`${context.config.fdcBaseUrl}/foods/search`);
  url.searchParams.set("api_key", context.config.fdcApiKey);

  try {
    const result = await fetchJsonWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query,
          dataType: FDC_DATA_TYPES,
          pageSize: 8,
          pageNumber: 1,
        }),
      },
      8500,
    );
    const foods = result.ok && Array.isArray(result.body?.foods) ? result.body.foods : [];
    writeCache(context.stores.productCache, `fdc:${canonicalText(query)}`, foods);
    return foods;
  } catch {
    return [];
  }
}

function scoreFdcFood(food, component) {
  const query = component.name;
  const queryTokens = tokenSet(query);
  const description = food.description || "";
  const foodTokens = tokenSet(description);
  const preparationTokens = tokenSet(component.preparation || "");
  let score = 0;
  for (const token of queryTokens) {
    if (foodTokens.has(token)) score += token.length > 4 ? 2 : 1;
  }
  if ([...coreQueryTokens(queryTokens)].every((token) => foodTokens.has(token))) score += 2;
  if (!preparationTokens.size && foodTokens.has("raw")) score += 2;
  if (food.dataType === "Survey (FNDDS)") score += 3;
  if (food.dataType === "Foundation") score += 2;
  if (food.dataType === "SR Legacy") score += 1;
  if (preparationTokens.size && [...preparationTokens].some((token) => foodTokens.has(token))) score += 1;
  score -= preparationConflictPenalty(foodTokens, preparationTokens);
  score -= missingCoreTokenPenalty(queryTokens, foodTokens);
  score -= transformedFoodPenalty(queryTokens, foodTokens, preparationTokens);
  return score;
}

function tokenSet(value) {
  const tokens = new Set();
  for (const token of tokenize(value)) {
    tokens.add(token);
    tokens.add(singularize(token));
  }
  return tokens;
}

function singularize(token) {
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith("oes") && token.length > 4) return token.slice(0, -2);
  if (token.endsWith("s") && token.length > 3) return token.slice(0, -1);
  return token;
}

function coreQueryTokens(queryTokens) {
  const optional = new Set(["cherry", "baby", "mixed", "fresh", "raw", "sliced", "diced", "chopped"]);
  return [...queryTokens].filter((token) => !optional.has(token));
}

function preparationConflictPenalty(foodTokens, preparationTokens) {
  const conflicts = [
    { token: "fried", allowed: ["fried"] },
    { token: "tempura", allowed: ["fried", "tempura"] },
    { token: "creamed", allowed: ["cream", "creamed"] },
    { token: "dessert", allowed: ["dessert", "sweet"] },
    { token: "soup", allowed: ["soup", "stew"] },
  ];

  return conflicts.reduce((penalty, conflict) => {
    if (!foodTokens.has(conflict.token)) return penalty;
    if (conflict.allowed.some((token) => preparationTokens.has(token))) return penalty;
    return penalty + 4;
  }, 0);
}

function missingCoreTokenPenalty(queryTokens, foodTokens) {
  let penalty = 0;
  for (const token of coreQueryTokens(queryTokens)) {
    if (!foodTokens.has(token)) penalty += token.length > 4 ? 5 : 3;
  }
  return penalty;
}

function transformedFoodPenalty(queryTokens, foodTokens, preparationTokens) {
  let penalty = 0;
  const transformations = [
    ["butter", 6],
    ["oil", 8],
    ["candied", 6],
    ["dried", 5],
    ["dehydrated", 7],
    ["juice", 5],
    ["nectar", 5],
    ["canned", 3],
    ["frozen", 3],
    ["unprepared", 5],
    ["beverage", 7],
    ["cream", 7],
    ["nut", 5],
    ["grain", 5],
    ["soup", 4],
    ["fried", 4],
    ["with", 2],
  ];

  for (const [token, value] of transformations) {
    if (!foodTokens.has(token)) continue;
    if (queryTokens.has(token) || preparationTokens.has(token)) continue;
    penalty += value;
  }

  if (queryTokens.has("tomato") && !foodTokens.has("tomato")) penalty += 6;
  if (queryTokens.has("almond") && !foodTokens.has("almond")) penalty += 6;
  if (queryTokens.has("carrot") && !foodTokens.has("carrot")) penalty += 6;
  if (queryTokens.has("cauliflower") && !foodTokens.has("cauliflower")) penalty += 6;
  if (queryTokens.has("cantaloupe") && !foodTokens.has("cantaloupe") && !foodTokens.has("melon")) penalty += 6;

  return penalty;
}

function nutritionFromFdcFood(food) {
  const nutrients = food.foodNutrients || [];
  const calories = nutrientValue(nutrients, NUTRIENT_KEYS.calories);
  if (!Number.isFinite(calories) || calories <= 0) return null;
  return {
    calories,
    protein: nutrientValue(nutrients, NUTRIENT_KEYS.protein, 0),
    carbs: nutrientValue(nutrients, NUTRIENT_KEYS.carbs, 0),
    fat: nutrientValue(nutrients, NUTRIENT_KEYS.fat, 0),
    fiber: nutrientValue(nutrients, NUTRIENT_KEYS.fiber, 0),
  };
}

function nutrientValue(nutrients, names, fallback = NaN) {
  const candidates = Array.isArray(names) ? names : [names];
  const match = nutrients.find((nutrient) => candidates.includes(nutrient.nutrientName));
  const value = toNumber(match?.value ?? match?.amount, fallback);
  return Number.isFinite(value) ? value : fallback;
}

function componentCandidates(analysis) {
  const components = Array.isArray(analysis.components) ? analysis.components : [];
  const items = Array.isArray(analysis.items) ? analysis.items : [];
  const sourceEntries = components.length ? components : items;
  return sourceEntries
    .map((entry) => ({
      name: String(entry.name || ""),
      portionGrams: Math.round(toNumber(entry.portionGrams, 0)),
      confidence: Math.max(0, Math.min(1, toNumber(entry.confidence, analysis.confidence || 0.5))),
    }))
    .filter((entry) => entry.name && entry.portionGrams > 0);
}

function addScaled(total, per100, grams) {
  const scaled = scaleNutrients(per100, grams);
  return {
    calories: total.calories + scaled.calories,
    protein: total.protein + scaled.protein,
    carbs: total.carbs + scaled.carbs,
    fat: total.fat + scaled.fat,
    fiber: total.fiber + scaled.fiber,
  };
}

function scaleNutrients(per100, grams) {
  const scale = grams / 100;
  return {
    calories: per100.calories * scale,
    protein: per100.protein * scale,
    carbs: per100.carbs * scale,
    fat: per100.fat * scale,
    fiber: per100.fiber * scale,
  };
}

function readCache(store, key, ttlMs) {
  if (!store) return undefined;
  const cache = store.read();
  const entry = cache.entries?.[key];
  if (!entry) return undefined;
  if (ttlMs && Date.now() - entry.updatedAt > ttlMs) return undefined;
  if (Array.isArray(entry.value) && entry.value.length === 0) return undefined;
  return entry.value;
}

function writeCache(store, key, value) {
  if (!store) return;
  store.update((cache) => ({
    ...cache,
    entries: {
      ...(cache.entries || {}),
      [key]: {
        updatedAt: Date.now(),
        value,
      },
    },
  }));
}

module.exports = {
  resolveWithUsdaFdc,
};
