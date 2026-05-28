const {
  clamp,
  normalizePortionGrams,
  toNumber,
  toRange,
} = require("../lib/text");

function normalizeAnalysis(raw, model, source) {
  const calories = Math.round(toNumber(raw.calories, raw.totalCalories ?? 0));
  const macros = raw.macros || raw.nutrition || {};
  const calorieRange = toRange(raw.calorieRange || raw.caloriesRange, calories || 500);
  const items = Array.isArray(raw.items) ? raw.items : [];
  const firstItem = items[0] || {};
  const label = String(raw.label || raw.mealName || firstItem.name || "Estimated meal");
  const portionGrams = normalizePortionGrams(raw.portionGrams ?? firstItem.portionGrams, calories);
  const productClues = raw.productClues || raw.product || {};
  const nutritionLabel = raw.nutritionLabel || {};

  return {
    source,
    model,
    label,
    confidence: clamp(toNumber(raw.confidence, 0.5)),
    nutritionSource: "vlm_estimate",
    resolutionStatus: "estimated",
    estimatedFallback: false,
    qualityFlags: [],
    calories,
    calorieRange,
    analysisMode: String(raw.analysisMode || raw.mode || "meal_estimate"),
    productClues: {
      brand: String(productClues.brand || raw.brand || ""),
      productName: String(productClues.productName || productClues.name || raw.productName || ""),
      visibleText: Array.isArray(productClues.visibleText)
        ? productClues.visibleText.slice(0, 12).map(String)
        : [],
      barcode: String(productClues.barcode || raw.barcode || "").replace(/\D/g, ""),
    },
    nutritionLabel: {
      servingSizeText: String(nutritionLabel.servingSizeText || ""),
      servingGrams: Math.round(toNumber(nutritionLabel.servingGrams, 0)),
      calories: Math.round(toNumber(nutritionLabel.calories, 0)),
      macros: {
        protein: Math.round(toNumber(nutritionLabel.macros?.protein, nutritionLabel.protein ?? 0)),
        carbs: Math.round(toNumber(nutritionLabel.macros?.carbs, nutritionLabel.carbs ?? 0)),
        fat: Math.round(toNumber(nutritionLabel.macros?.fat, nutritionLabel.fat ?? 0)),
        fiber: Math.round(toNumber(nutritionLabel.macros?.fiber, nutritionLabel.fiber ?? 0)),
      },
      confidence: clamp(toNumber(nutritionLabel.confidence, 0)),
    },
    portionGrams,
    macros: {
      protein: Math.round(toNumber(macros.protein, raw.protein ?? 0)),
      carbs: Math.round(toNumber(macros.carbs, raw.carbs ?? 0)),
      fat: Math.round(toNumber(macros.fat, raw.fat ?? 0)),
      fiber: Math.round(toNumber(macros.fiber, raw.fiber ?? 0)),
    },
    components: Array.isArray(raw.components)
      ? raw.components.slice(0, 12).map((component) => normalizeComponent(component, raw.confidence))
      : [],
    items: items.map((item) => normalizeItem(item, label, calories, raw.confidence)),
    hiddenCalorieRisks: Array.isArray(raw.hiddenCalorieRisks)
      ? raw.hiddenCalorieRisks.slice(0, 6).map(String)
      : [],
    questions: Array.isArray(raw.questions)
      ? raw.questions.slice(0, 3).map(String)
      : ["Any added oil, butter, cream, dressing, or sugar?", "Did you eat all of it?"],
    notes: String(raw.notes || raw.assumptions || ""),
  };
}

function normalizeComponent(component, fallbackConfidence) {
  const name = String(component.name || "");
  const rawGrams = normalizePortionGrams(component.portionGrams, 0);
  const visible = component.visible === false ? false : true;
  return {
    name,
    portionGrams: inferComponentGrams(name, rawGrams, visible),
    preparation: String(component.preparation || ""),
    confidence: clamp(toNumber(component.confidence, fallbackConfidence ?? 0.5)),
    visible,
    boundingBox: normalizeBoundingBox(component.boundingBox || component.bbox || component.box),
  };
}

function normalizeBoundingBox(value) {
  if (!value || typeof value !== "object") return null;
  const x = clamp(toNumber(value.x ?? value.left, NaN));
  const y = clamp(toNumber(value.y ?? value.top, NaN));
  const width = clamp(toNumber(value.width ?? value.w, NaN));
  const height = clamp(toNumber(value.height ?? value.h, NaN));
  if (![x, y, width, height].every(Number.isFinite)) return null;
  if (width <= 0 || height <= 0) return null;
  return {
    x,
    y,
    width: Math.min(width, 1 - x),
    height: Math.min(height, 1 - y),
  };
}

function inferComponentGrams(name, grams, visible) {
  if (!visible || !name.trim()) return grams;
  const inferred = grams > 5 ? grams : defaultComponentGrams(name);
  return calibrateComponentGrams(name, inferred);
}

function calibrateComponentGrams(name, grams) {
  const text = name.toLowerCase();

  if (/\b(almonds?|walnuts?|pecans?|cashews?|peanuts?|pistachios?|nuts?|seeds?)\b/.test(text)) {
    return Math.max(30, grams);
  }
  if (/\b(cauliflowers?)\b/.test(text)) return Math.min(grams, 60);
  if (/\b(cantaloupes?|melons?)\b/.test(text)) return Math.min(grams, 75);
  if (/\b(corns?)\b/.test(text)) return Math.min(grams, 60);
  if (/\b(cherry tomatoes|cherry tomato|tomatoes|tomato)\b/.test(text)) return Math.min(grams, 75);

  return grams;
}

function defaultComponentGrams(name) {
  const text = name.toLowerCase();

  if (/\b(almonds?|walnuts?|pecans?|cashews?|peanuts?|pistachios?|nuts?|seeds?)\b/.test(text)) return 30;
  if (/\b(apples?|pears?|oranges?|bananas?|peaches?)\b/.test(text)) return 150;
  if (/\b(berry|berries|grape)\b/.test(text)) return 100;
  if (/\b(cantaloupes?|melons?|pineapples?|mangos?|mangoes?)\b/.test(text)) return 120;
  if (/\b(cauliflowers?|broccoli|carrots?|zucchini|cucumbers?|peppers?|vegetables?)\b/.test(text)) return 85;
  if (/\b(tomato|tomatoes|cherry tomato)\b/.test(text)) return 75;
  if (/\b(corns?)\b/.test(text)) return 90;
  if (/\b(rice|pasta|noodles?|grains?|quinoa|oats?|potatoes?)\b/.test(text)) return 180;
  if (/\b(chicken|beef|pork|lamb|turkey|fish|salmon|tofu|eggs?)\b/.test(text)) return 140;
  if (/\b(sauce|dressing|oil|butter|cream|gravy|dip)\b/.test(text)) return 20;
  if (/\b(cheese)\b/.test(text)) return 28;
  if (/\b(bread|toast|tortillas?|buns?)\b/.test(text)) return 50;

  return 85;
}

function normalizeItem(item, label, totalCalories, fallbackConfidence) {
  const itemCalories = Math.round(toNumber(item.calories, 0));
  const itemGrams = normalizePortionGrams(item.portionGrams, itemCalories);
  const itemName = String(item.name || "Food item");
  return {
    name:
      itemCalories === totalCalories &&
      label.length > itemName.length &&
      itemName.trim().split(/\s+/).length <= 2
        ? label
        : itemName,
    portionGrams: itemGrams,
    calories: itemCalories,
    protein: Math.round(toNumber(item.protein, 0)),
    carbs: Math.round(toNumber(item.carbs, 0)),
    fat: Math.round(toNumber(item.fat, 0)),
    fiber: Math.round(toNumber(item.fiber, 0)),
    confidence: clamp(toNumber(item.confidence, fallbackConfidence ?? 0.5)),
    assumptions: Array.isArray(item.assumptions) ? item.assumptions.slice(0, 4).map(String) : [],
  };
}

module.exports = {
  normalizeAnalysis,
};
