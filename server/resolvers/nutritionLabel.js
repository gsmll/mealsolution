const { toNumber } = require("../lib/text");

function resolveWithVisibleNutritionLabel(analysis) {
  const label = analysis.nutritionLabel || {};
  const calories = Math.round(toNumber(label.calories, 0));
  if (!["nutrition_label", "packaged_product"].includes(analysis.analysisMode)) return null;
  if (calories <= 0) return null;

  const macros = label.macros || {};
  const portionGrams = Math.round(toNumber(label.servingGrams, analysis.portionGrams || 0));
  const confidence = label.confidence ? Math.max(analysis.confidence, toNumber(label.confidence, 0.82)) : 0.82;

  return {
    ...analysis,
    source: `${analysis.source}+visible-label`,
    confidence,
    nutritionSource: "visible_nutrition_label",
    resolutionStatus: "verified_visible_label",
    estimatedFallback: false,
    qualityFlags: [
      ...new Set([
        ...(analysis.qualityFlags || []),
        "passive_label_read_from_frame",
        "verify_if_label_was_blurry",
      ]),
    ],
    calories,
    calorieRange: [calories, calories],
    portionGrams,
    macros: {
      protein: Math.round(toNumber(macros.protein, 0)),
      carbs: Math.round(toNumber(macros.carbs, 0)),
      fat: Math.round(toNumber(macros.fat, 0)),
      fiber: Math.round(toNumber(macros.fiber, 0)),
    },
    items: [
      {
        name: analysis.label,
        portionGrams,
        calories,
        protein: Math.round(toNumber(macros.protein, 0)),
        carbs: Math.round(toNumber(macros.carbs, 0)),
        fat: Math.round(toNumber(macros.fat, 0)),
        fiber: Math.round(toNumber(macros.fiber, 0)),
        confidence,
        assumptions: ["Read from visible Nutrition Facts panel in the frame."],
      },
    ],
    hiddenCalorieRisks: [],
    questions: ["Only adjust if you ate a different serving size than the visible label."],
    notes: "Nutrition came from a passively visible label in the captured frame.",
  };
}

module.exports = {
  resolveWithVisibleNutritionLabel,
};
