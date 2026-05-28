const { toNumber, toRange } = require("../lib/text");

const HIDDEN_ADDS = {
  oil: { calories: 120, protein: 0, carbs: 0, fat: 14, fiber: 0 },
  butter: { calories: 102, protein: 0, carbs: 0, fat: 12, fiber: 0 },
  cream: { calories: 90, protein: 1, carbs: 1, fat: 10, fiber: 0 },
  dressing: { calories: 110, protein: 0, carbs: 2, fat: 11, fiber: 0 },
  sugar: { calories: 49, protein: 0, carbs: 13, fat: 0, fiber: 0 },
};

function applyPostResolutionAdjustments(analysis, payload) {
  if (analysis.nutritionSource === "vlm_estimate") return analysis;

  const percent = Math.max(0, Math.min(100, toNumber(payload.percentEaten, 100))) / 100;
  const hiddenAdds = Array.isArray(payload.hiddenAdds) ? payload.hiddenAdds : [];
  let next = percent < 1 ? scaleAnalysis(analysis, percent) : analysis;

  hiddenAdds.forEach((key) => {
    if (HIDDEN_ADDS[key]) next = addHiddenCalories(next, key, HIDDEN_ADDS[key]);
  });

  return next;
}

function scaleAnalysis(analysis, scale) {
  const calories = Math.round(analysis.calories * scale);
  const macros = scaleMacros(analysis.macros, scale);
  const items = (analysis.items || []).map((item) => ({
    ...item,
    calories: Math.round(toNumber(item.calories, 0) * scale),
    portionGrams: Math.round(toNumber(item.portionGrams, 0) * scale),
    protein: Math.round(toNumber(item.protein, 0) * scale),
    carbs: Math.round(toNumber(item.carbs, 0) * scale),
    fat: Math.round(toNumber(item.fat, 0) * scale),
    fiber: Math.round(toNumber(item.fiber, 0) * scale),
    assumptions: [...(item.assumptions || []), `Scaled to ${Math.round(scale * 100)}% eaten.`],
  }));

  return {
    ...analysis,
    calories,
    calorieRange: [calories, calories],
    portionGrams: Math.round(toNumber(analysis.portionGrams, 0) * scale),
    macros,
    items,
    qualityFlags: [...new Set([...(analysis.qualityFlags || []), "scaled_for_percent_eaten"])],
  };
}

function addHiddenCalories(analysis, key, add) {
  const calories = Math.round(toNumber(analysis.calories, 0) + add.calories);
  const macros = {
    protein: Math.round(toNumber(analysis.macros?.protein, 0) + add.protein),
    carbs: Math.round(toNumber(analysis.macros?.carbs, 0) + add.carbs),
    fat: Math.round(toNumber(analysis.macros?.fat, 0) + add.fat),
    fiber: Math.round(toNumber(analysis.macros?.fiber, 0) + add.fiber),
  };
  const hiddenItem = {
    name: `Added ${key}`,
    portionGrams: 0,
    calories: add.calories,
    protein: add.protein,
    carbs: add.carbs,
    fat: add.fat,
    fiber: add.fiber,
    confidence: 0.75,
    assumptions: ["Added from user-selected hidden calorie flag."],
  };

  return {
    ...analysis,
    calories,
    calorieRange: toRange(null, calories),
    macros,
    items: [...(analysis.items || []), hiddenItem],
    hiddenCalorieRisks: [...new Set([...(analysis.hiddenCalorieRisks || []), key])],
    qualityFlags: [...new Set([...(analysis.qualityFlags || []), "user_hidden_calorie_adjustment"])],
  };
}

function scaleMacros(macros, scale) {
  return {
    protein: Math.round(toNumber(macros?.protein, 0) * scale),
    carbs: Math.round(toNumber(macros?.carbs, 0) * scale),
    fat: Math.round(toNumber(macros?.fat, 0) * scale),
    fiber: Math.round(toNumber(macros?.fiber, 0) * scale),
  };
}

module.exports = {
  HIDDEN_ADDS,
  applyPostResolutionAdjustments,
};
