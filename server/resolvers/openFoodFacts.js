const { fetchJsonWithTimeout } = require("../lib/http");
const { canonicalText, toNumber, tokenize } = require("../lib/text");

function openFoodFactsHeaders() {
  return {
    "User-Agent": "MealScanMVP/0.1 (local prototype; contact: none)",
    Accept: "application/json",
  };
}

function productSearchTerms(analysis) {
  const clues = analysis.productClues || {};
  return [
    clues.brand,
    clues.productName,
    analysis.label,
    ...(clues.visibleText || []),
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

async function resolveWithOpenFoodFacts(analysis, options = {}) {
  if (!["packaged_product", "nutrition_label"].includes(analysis.analysisMode)) return null;

  const barcode = analysis.productClues?.barcode;
  const barcodeProduct = await fetchOpenFoodFactsByBarcode(barcode, options);
  const products = barcodeProduct ? [barcodeProduct] : await searchOpenFoodFacts(analysis, options);
  const best = products
    .map((product) => ({ product, score: scoreOpenFoodFactsProduct(product, analysis) }))
    .sort((a, b) => b.score - a.score)[0];

  if (!best || best.score < (barcodeProduct ? 5 : minimumProductMatchScore(analysis))) return null;

  const nutrition = nutritionFromOpenFoodFacts(best.product);
  if (!nutrition) return null;

  const label = [best.product.brands, best.product.product_name].filter(Boolean).join(" - ");
  return {
    ...analysis,
    source: `${analysis.source}+openfoodfacts`,
    label: label || analysis.label,
    confidence: Math.max(analysis.confidence, 0.86),
    nutritionSource: "openfoodfacts",
    resolutionStatus: barcodeProduct ? "verified_exact_product_match" : "verified_product_match",
    estimatedFallback: false,
    qualityFlags: [],
    calories: nutrition.calories,
    calorieRange: [nutrition.calories, nutrition.calories],
    portionGrams: nutrition.portionGrams,
    macros: nutrition.macros,
    items: [
      {
        name: label || analysis.label,
        portionGrams: nutrition.portionGrams,
        calories: nutrition.calories,
        protein: nutrition.macros.protein,
        carbs: nutrition.macros.carbs,
        fat: nutrition.macros.fat,
        fiber: nutrition.macros.fiber,
        confidence: Math.max(analysis.confidence, 0.86),
        assumptions: [`Open Food Facts match, basis: ${nutrition.sourceBasis}.`],
      },
    ],
    hiddenCalorieRisks: [],
    questions: [
      "Only adjust if this is a different package variant or serving size.",
    ],
    notes: `Matched Open Food Facts product code ${best.product.code || "unknown"} with score ${best.score}.`,
    resolvedProduct: {
      provider: "openfoodfacts",
      code: best.product.code || "",
      brand: best.product.brands || "",
      productName: best.product.product_name || "",
      score: best.score,
    },
  };
}

async function fetchOpenFoodFactsByBarcode(barcode, options = {}) {
  if (!barcode || barcode.length < 8) return null;
  const cacheKey = `barcode:${barcode}`;
  const cached = readProductCache(options.productCache, cacheKey, options.cacheTtlMs);
  if (cached !== undefined) return cached;

  const url = new URL(`https://world.openfoodfacts.org/api/v2/product/${barcode}.json`);
  url.searchParams.set(
    "fields",
    "code,product_name,brands,quantity,serving_size,nutriments,image_front_url",
  );
  try {
    const result = await fetchJsonWithTimeout(url, { headers: openFoodFactsHeaders() });
    const product = result.ok && result.body?.status === 1 ? result.body.product : null;
    writeProductCache(options.productCache, cacheKey, product);
    return product;
  } catch {
    return null;
  }
}

async function searchOpenFoodFacts(analysis, options = {}) {
  const clues = analysis.productClues || {};
  const queries = [
    productSearchTerms(analysis),
    [clues.brand, clues.productName].filter(Boolean).join(" "),
    clues.productName,
    analysis.label,
    ...(clues.visibleText || []),
  ]
    .flatMap((query) => searchVariants(query))
    .map((query) => String(query || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const seenQueries = [...new Set(queries)].slice(0, 8);
  const productsByCode = new Map();

  for (const searchTerms of seenQueries) {
    const cacheKey = `search:${canonicalText(searchTerms)}`;
    const cached = readProductCache(options.productCache, cacheKey, options.cacheTtlMs);
    const products = cached !== undefined ? cached : await fetchOpenFoodFactsSearch(searchTerms, options);

    products.forEach((product) => {
      const key = product.code || `${product.brands || ""}:${product.product_name || ""}`;
      if (key && !productsByCode.has(key)) productsByCode.set(key, product);
    });
  }

  return [...productsByCode.values()];
}

async function fetchOpenFoodFactsSearch(searchTerms, options = {}) {
  const url = new URL("https://world.openfoodfacts.org/cgi/search.pl");
  url.searchParams.set("search_terms", searchTerms);
  url.searchParams.set("search_simple", "1");
  url.searchParams.set("action", "process");
  url.searchParams.set("json", "1");
  url.searchParams.set("page_size", "15");
  url.searchParams.set(
    "fields",
    "code,product_name,brands,quantity,serving_size,nutriments,image_front_url",
  );

  try {
    const result = await fetchJsonWithTimeout(url, { headers: openFoodFactsHeaders() });
    const products = result.ok && Array.isArray(result.body?.products) ? result.body.products : [];
    writeProductCache(options.productCache, `search:${canonicalText(searchTerms)}`, products);
    return products;
  } catch {
    return [];
  }
}

function searchVariants(query) {
  const text = String(query || "").trim();
  if (!text) return [];
  const variants = [
    text,
    text.replace(/trader\s+joes/gi, "trader joe's"),
    text.replace(/trader\s+joe'?s/gi, "trader joes"),
    canonicalText(text),
  ];
  return [...new Set(variants)];
}

function scoreOpenFoodFactsProduct(product, analysis) {
  const expectedTokens = new Set(tokenize(productSearchTerms(analysis)));
  const productText = `${product.brands || ""} ${product.product_name || ""}`;
  const productTokens = new Set(tokenize(productText));
  let score = 0;

  for (const token of expectedTokens) {
    if (productTokens.has(token)) score += token.length > 4 ? 2 : 1;
  }

  const clues = analysis.productClues || {};
  const brandTokens = tokenize(clues.brand);
  const productBrandText = canonicalText(product.brands || "");
  if (brandTokens.length && brandTokens.every((token) => productBrandText.includes(token))) {
    score += 8;
  }

  const productNameTokens = tokenize(clues.productName || analysis.label);
  const overlap = productNameTokens.filter((token) => productTokens.has(token)).length;
  if (productNameTokens.length >= 2 && overlap >= Math.min(2, productNameTokens.length)) {
    score += 4;
  }

  const hasNutrition =
    product.nutriments &&
    (Number.isFinite(Number(product.nutriments["energy-kcal_serving"])) ||
      Number.isFinite(Number(product.nutriments["energy-kcal_100g"])));
  if (hasNutrition) score += 5;
  if (product.image_front_url) score += 1;
  return score;
}

function minimumProductMatchScore(analysis) {
  const clues = analysis.productClues || {};
  const hasBrandClue = tokenize(clues.brand).length > 0;
  const productTokenCount = tokenize(clues.productName || analysis.label).length;
  if (hasBrandClue) return 8;
  if (productTokenCount >= 3) return 10;
  return 16;
}

function parseServingGrams(servingSize) {
  const text = String(servingSize || "").toLowerCase();
  const gramMatch = text.match(/([\d.]+)\s*g\b/);
  if (gramMatch) return Math.round(Number(gramMatch[1]));
  const ozMatch = text.match(/([\d.]+)\s*oz\b/);
  if (ozMatch) return Math.round(Number(ozMatch[1]) * 28.3495);
  return 0;
}

function nutrimentValue(nutriments, key) {
  return toNumber(nutriments?.[key], NaN);
}

function nutritionFromOpenFoodFacts(product) {
  const nutriments = product.nutriments || {};
  const servingGrams = parseServingGrams(product.serving_size || product.quantity);
  const caloriesServing = nutrimentValue(nutriments, "energy-kcal_serving");
  const proteinServing = nutrimentValue(nutriments, "proteins_serving");
  const carbsServing = nutrimentValue(nutriments, "carbohydrates_serving");
  const fatServing = nutrimentValue(nutriments, "fat_serving");
  const fiberServing = nutrimentValue(nutriments, "fiber_serving");

  if (Number.isFinite(caloriesServing)) {
    return {
      calories: Math.round(caloriesServing),
      portionGrams: servingGrams,
      macros: {
        protein: Math.round(Number.isFinite(proteinServing) ? proteinServing : 0),
        carbs: Math.round(Number.isFinite(carbsServing) ? carbsServing : 0),
        fat: Math.round(Number.isFinite(fatServing) ? fatServing : 0),
        fiber: Math.round(Number.isFinite(fiberServing) ? fiberServing : 0),
      },
      sourceBasis: "serving",
    };
  }

  const calories100g = nutrimentValue(nutriments, "energy-kcal_100g");
  if (!Number.isFinite(calories100g)) return null;

  const grams = servingGrams || 100;
  const scale = grams / 100;
  return {
    calories: Math.round(calories100g * scale),
    portionGrams: grams,
    macros: {
      protein: Math.round(toNumber(nutriments.proteins_100g, 0) * scale),
      carbs: Math.round(toNumber(nutriments.carbohydrates_100g, 0) * scale),
      fat: Math.round(toNumber(nutriments.fat_100g, 0) * scale),
      fiber: Math.round(toNumber(nutriments.fiber_100g, 0) * scale),
    },
    sourceBasis: servingGrams ? "per_100g_scaled_to_serving" : "per_100g",
  };
}

function readProductCache(store, key, ttlMs) {
  if (!store) return undefined;
  const cache = store.read();
  const entry = cache.entries?.[key];
  if (!entry) return undefined;
  if (ttlMs && Date.now() - entry.updatedAt > ttlMs) return undefined;
  if (Array.isArray(entry.value) && entry.value.length === 0) return undefined;
  return entry.value;
}

function writeProductCache(store, key, value) {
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
  nutritionFromOpenFoodFacts,
  productSearchTerms,
  resolveWithOpenFoodFacts,
  scoreOpenFoodFactsProduct,
  searchOpenFoodFacts,
};
