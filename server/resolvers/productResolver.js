const { toRange } = require("../lib/text");
const { applyPostResolutionAdjustments } = require("./adjustments");
const { resolveWithVisibleNutritionLabel } = require("./nutritionLabel");
const { resolveWithOpenFoodFacts } = require("./openFoodFacts");
const { resolveWithRestaurantMenu } = require("./restaurantMenu");
const { resolveWithUsdaFdc } = require("./usdaFdc");
const { resolveWithUserMemory } = require("./userMemory");

async function resolveNutrition(analysis, payload, context) {
  const visibleLabelMatch = resolveWithVisibleNutritionLabel(analysis);
  if (visibleLabelMatch) return applyPostResolutionAdjustments(visibleLabelMatch, payload);

  const memoryMatch = resolveWithUserMemory(analysis, context.stores);
  if (memoryMatch) return applyPostResolutionAdjustments(memoryMatch, payload);

  const restaurantMatch = resolveWithRestaurantMenu(analysis, payload);
  if (restaurantMatch) return applyPostResolutionAdjustments(restaurantMatch, payload);

  try {
    const openFoodFactsMatch = await resolveWithOpenFoodFacts(analysis, {
      productCache: context.stores.productCache,
      cacheTtlMs: context.config.cacheTtlMs,
    });
    if (openFoodFactsMatch) return applyPostResolutionAdjustments(openFoodFactsMatch, payload);
  } catch (error) {
    return markResolverError(analysis, error);
  }

  const usdaFdcMatch = await resolveWithUsdaFdc(analysis, payload, context, { strict: true });
  if (usdaFdcMatch) return applyPostResolutionAdjustments(usdaFdcMatch, payload);

  const usdaFdcLooseMatch = await resolveWithUsdaFdc(analysis, payload, context, { strict: false });
  if (usdaFdcLooseMatch) return applyPostResolutionAdjustments(usdaFdcLooseMatch, payload);

  if (["packaged_product", "nutrition_label"].includes(analysis.analysisMode)) {
    return markUnverifiedPackageEstimate(analysis);
  }

  return analysis;
}

function markUnverifiedPackageEstimate(analysis) {
  return {
    ...analysis,
    source: `${analysis.source}+unverified-package`,
    nutritionSource: "vlm_estimate",
    resolutionStatus: "unverified_estimate",
    estimatedFallback: true,
    qualityFlags: [
      ...new Set([
        ...(analysis.qualityFlags || []),
        "packaged_product_without_verified_database_match",
        "needs_clearer_passive_product_clues",
      ]),
    ],
    calorieRange: analysis.calories ? toRange(null, analysis.calories) : [0, 0],
    questions: [
      "Try to keep the package front or nutrition panel in view for a moment.",
      "Is this the exact serving size you ate?",
    ],
    notes:
      "Packaged product detected, but passive product clues did not produce a verified database match. Treat calories/macros as unverified.",
  };
}

function markResolverError(analysis, error) {
  return {
    ...analysis,
    source: `${analysis.source}+resolver-error`,
    nutritionSource: "vlm_estimate",
    resolutionStatus: "resolver_error_estimate",
    estimatedFallback: true,
    qualityFlags: [
      ...new Set([
        ...(analysis.qualityFlags || []),
        "product_database_lookup_failed",
        "passive_product_lookup_failed",
      ]),
    ],
    questions: [
      "Keep brand/product text or a nutrition panel visible if possible.",
      "Try again when product database lookup is available.",
    ],
    notes: `Product resolver failed: ${error.message}`,
  };
}

module.exports = {
  resolveNutrition,
};
