const { toNumber } = require("../lib/text");

function buildPrompt(payload) {
  const hint = String(payload.mealHint || "").trim() || "none";
  const portion = String(payload.portion || "regular");
  const hiddenAdds = Array.isArray(payload.hiddenAdds) ? payload.hiddenAdds.join(", ") : "none";
  const percentEaten = toNumber(payload.percentEaten, 100);
  const signal = payload.localSignals || {};

  return `
Analyze the meal image and return valid JSON (no markdown, no explanation).

Context: meal hint="${hint}", portion="${portion}", hidden adds="${hiddenAdds || "none"}", eaten=${percentEaten}%, gate score=${toNumber(signal.foodScore, 0).toFixed(2)}

Analysis mode: "visible_food" | "packaged_product" | "nutrition_label" | "menu_item" | "no_food"

For packaged products: extract brand, productName, visibleText, barcode. Do NOT invent ingredient breakdowns. Still provide a fallback calorie estimate from the product identity.

For visible meals: list components with estimated grams, preparation (raw/grilled/fried/steamed/sauce/dressing), and an approximate boundingBox for each visible component. boundingBox is normalized image coordinates from 0 to 1: x, y, width, height. Use null if you cannot localize the component. Do not return 0g for a visible named component; use at least 10g or omit the component if it is not actually visible. Use typical serving sizes if uncertain: protein ~140g, grains ~180g, vegetables ~85g, fruit ~150g, nuts/seeds ~30g, sauces/oil ~14-30g. Use standard USDA ingredient names.

If nutrition facts are visible, transcribe them into nutritionLabel and prioritize those values.

PortionGrams must be grams. Convert ounces to grams. For packaged entrees, the first item is the whole meal.

Include calorieRange, hiddenCalorieRisks (oil/butter/cream/dressing/cheese/sugar/fried prep), and at most 2 questions only when passive improvement is impossible.

If no food visible: calories=0, confidence<0.25.

JSON shape:
{
  "label": "short meal name",
  "analysisMode": "visible_food",
  "productClues": { "brand": "", "productName": "", "visibleText": [], "barcode": "" },
  "nutritionLabel": { "servingSizeText": "", "servingGrams": 0, "calories": 0, "macros": { "protein": 0, "carbs": 0, "fat": 0, "fiber": 0 }, "confidence": 0 },
  "components": [{ "name": "ingredient", "portionGrams": 0, "preparation": "raw", "visible": true, "confidence": 0, "boundingBox": { "x": 0, "y": 0, "width": 0, "height": 0 } }],
  "confidence": 0,
  "calories": 0,
  "calorieRange": [0, 0],
  "portionGrams": 0,
  "macros": { "protein": 0, "carbs": 0, "fat": 0, "fiber": 0 },
  "items": [{ "name": "food item", "portionGrams": 0, "calories": 0, "protein": 0, "carbs": 0, "fat": 0, "fiber": 0, "confidence": 0, "assumptions": [] }],
  "hiddenCalorieRisks": [],
  "questions": [],
  "notes": ""
}`;
}

module.exports = {
  buildPrompt,
};
