const crypto = require("crypto");
const { canonicalText, toNumber, tokenize } = require("../lib/text");

function resolveWithUserMemory(analysis, stores) {
  const corrections = stores.corrections.read().corrections || [];
  const best = corrections
    .map((correction) => ({ correction, score: scoreCorrection(correction, analysis) }))
    .sort((a, b) => b.score - a.score)[0];

  if (!best || best.score < 9) return null;

  const nutrition = normalizeCorrectionNutrition(best.correction.nutrition);
  if (!nutrition) return null;

  return {
    ...analysis,
    source: `${analysis.source}+user-memory`,
    label: best.correction.label || analysis.label,
    confidence: Math.max(analysis.confidence, 0.92),
    nutritionSource: "user_correction",
    resolutionStatus: "verified_user_correction",
    estimatedFallback: false,
    qualityFlags: [],
    calories: nutrition.calories,
    calorieRange: [nutrition.calories, nutrition.calories],
    portionGrams: nutrition.portionGrams,
    macros: nutrition.macros,
    items: [
      {
        name: best.correction.label || analysis.label,
        portionGrams: nutrition.portionGrams,
        calories: nutrition.calories,
        protein: nutrition.macros.protein,
        carbs: nutrition.macros.carbs,
        fat: nutrition.macros.fat,
        fiber: nutrition.macros.fiber,
        confidence: 0.92,
        assumptions: ["Matched saved correction memory."],
      },
    ],
    hiddenCalorieRisks: [],
    questions: ["Only adjust if this is a different serving than the learned meal."],
    notes: `Matched learned nutrition memory ${best.correction.id} with score ${best.score}.`,
    resolvedProduct: {
      provider: "user_memory",
      code: best.correction.id,
      brand: best.correction.productClues?.brand || "",
      productName: best.correction.productClues?.productName || best.correction.label || "",
      score: best.score,
    },
  };
}

function saveCorrection(body, stores) {
  const nutrition = normalizeCorrectionNutrition(body.nutrition || body);
  if (!nutrition) {
    const error = new Error("Correction requires calories and at least one nutrition value.");
    error.statusCode = 400;
    throw error;
  }

  const productClues = body.productClues || {};
  const correction = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    sourceAnalysisId: String(body.analysisId || ""),
    label: String(body.label || productClues.productName || "Corrected meal"),
    productClues: {
      brand: String(productClues.brand || body.brand || ""),
      productName: String(productClues.productName || body.productName || body.label || ""),
      barcode: String(productClues.barcode || body.barcode || "").replace(/\D/g, ""),
      visibleText: Array.isArray(productClues.visibleText) ? productClues.visibleText.slice(0, 12).map(String) : [],
    },
    nutrition,
    notes: String(body.notes || ""),
  };

  stores.corrections.update((data) => ({
    corrections: [correction, ...(data.corrections || [])].slice(0, 250),
  }));
  return correction;
}

function scoreCorrection(correction, analysis) {
  const correctionBarcode = correction.productClues?.barcode;
  const analysisBarcode = analysis.productClues?.barcode;
  if (correctionBarcode && analysisBarcode && correctionBarcode === analysisBarcode) return 100;

  const expectedText = [
    analysis.productClues?.brand,
    analysis.productClues?.productName,
    analysis.label,
    ...(analysis.productClues?.visibleText || []),
  ].join(" ");
  const correctionText = [
    correction.productClues?.brand,
    correction.productClues?.productName,
    correction.label,
    ...(correction.productClues?.visibleText || []),
  ].join(" ");

  const expectedTokens = new Set(tokenize(expectedText));
  const correctionTokens = new Set(tokenize(correctionText));
  let score = 0;
  for (const token of expectedTokens) {
    if (correctionTokens.has(token)) score += token.length > 4 ? 2 : 1;
  }

  const analysisBrand = canonicalText(analysis.productClues?.brand);
  const correctionBrand = canonicalText(correction.productClues?.brand);
  if (analysisBrand && correctionBrand && analysisBrand === correctionBrand) score += 6;

  return score;
}

function normalizeCorrectionNutrition(value) {
  const calories = Math.round(toNumber(value.calories, NaN));
  if (!Number.isFinite(calories) || calories <= 0) return null;

  const macros = value.macros || value;
  return {
    calories,
    portionGrams: Math.round(toNumber(value.portionGrams, 0)),
    macros: {
      protein: Math.round(toNumber(macros.protein, 0)),
      carbs: Math.round(toNumber(macros.carbs, 0)),
      fat: Math.round(toNumber(macros.fat, 0)),
      fiber: Math.round(toNumber(macros.fiber, 0)),
    },
  };
}

module.exports = {
  resolveWithUserMemory,
  saveCorrection,
};
