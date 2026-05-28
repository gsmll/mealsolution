const { canonicalText, toNumber, tokenize } = require("../lib/text");

function resolveWithRestaurantMenu(analysis, payload) {
  const menuItems = [
    ...(Array.isArray(payload.menuItems) ? payload.menuItems : []),
    ...(Array.isArray(payload.menuContext?.items) ? payload.menuContext.items : []),
    ...(Array.isArray(analysis.menuContext?.items) ? analysis.menuContext.items : []),
  ];
  if (!menuItems.length) return null;

  const query = [analysis.label, payload.mealHint, analysis.productClues?.productName].filter(Boolean).join(" ");
  const best = menuItems
    .map((item) => ({ item, score: scoreMenuItem(item, query, payload.menuContext?.restaurant) }))
    .filter((entry) => entry.score >= 6)
    .sort((a, b) => b.score - a.score)[0];
  if (!best) return null;

  const nutrition = normalizeMenuNutrition(best.item);
  if (!nutrition) return null;

  return {
    ...analysis,
    source: `${analysis.source}+restaurant-menu`,
    label: best.item.name || analysis.label,
    confidence: Math.max(analysis.confidence, best.item.official === false ? 0.78 : 0.88),
    nutritionSource: "official_restaurant_menu",
    resolutionStatus: best.item.official === false ? "restaurant_menu_match" : "verified_restaurant_menu_match",
    estimatedFallback: false,
    qualityFlags: [
      ...new Set([
        ...(analysis.qualityFlags || []),
        best.item.official === false ? "user_supplied_menu_context" : "official_restaurant_menu",
      ]),
    ],
    calories: nutrition.calories,
    calorieRange: [nutrition.calories, nutrition.calories],
    portionGrams: nutrition.portionGrams,
    macros: nutrition.macros,
    items: [
      {
        name: best.item.name || analysis.label,
        portionGrams: nutrition.portionGrams,
        calories: nutrition.calories,
        protein: nutrition.macros.protein,
        carbs: nutrition.macros.carbs,
        fat: nutrition.macros.fat,
        fiber: nutrition.macros.fiber,
        confidence: best.item.official === false ? 0.78 : 0.88,
        assumptions: ["Matched menu nutrition context."],
      },
    ],
    questions: ["Only adjust if you ate a modified item or partial serving."],
    notes: `Matched restaurant/menu item with score ${best.score}.`,
    resolvedProduct: {
      provider: "restaurant_menu",
      code: String(best.item.id || ""),
      brand: String(best.item.restaurant || payload.menuContext?.restaurant || ""),
      productName: String(best.item.name || ""),
      score: best.score,
    },
  };
}

function scoreMenuItem(item, query, expectedRestaurant) {
  const queryTokens = new Set(tokenize(query));
  const itemTokens = new Set(tokenize(item.name || ""));
  let score = 0;
  for (const token of queryTokens) {
    if (itemTokens.has(token)) score += token.length > 4 ? 2 : 1;
  }

  const expected = canonicalText(expectedRestaurant);
  const actual = canonicalText(item.restaurant);
  if (expected && actual && expected === actual) score += 5;
  if (item.official !== false) score += 2;
  return score;
}

function normalizeMenuNutrition(item) {
  const calories = Math.round(toNumber(item.calories, item.nutrition?.calories ?? 0));
  if (calories <= 0) return null;
  const macros = item.macros || item.nutrition?.macros || item.nutrition || {};
  return {
    calories,
    portionGrams: Math.round(toNumber(item.portionGrams, 0)),
    macros: {
      protein: Math.round(toNumber(macros.protein, 0)),
      carbs: Math.round(toNumber(macros.carbs, 0)),
      fat: Math.round(toNumber(macros.fat, 0)),
      fiber: Math.round(toNumber(macros.fiber, 0)),
    },
  };
}

module.exports = {
  resolveWithRestaurantMenu,
};
