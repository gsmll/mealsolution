const crypto = require("crypto");
const { normalizeAnalysis } = require("../extraction/normalize");
const { hashDataUrl, stableHash } = require("../lib/text");
const { analyzeWithConfiguredProvider } = require("../providers");
const { chooseNvidiaModel } = require("../providers/modelSelection");
const { applyPortionEstimation, normalizePortionPayload } = require("../portion/portionModel");
const { inferVisionPortionModel } = require("../portion/visionPortionAdapter");
const { resolveNutrition } = require("../resolvers/productResolver");
const { RESOLVER_PRIORITY } = require("../resolvers/sourceRanking");

const PIPELINE_VERSION = "nutrition-pipeline-2026-05-21-passive-meal-v5";

function createAnalysisPipeline(config, stores) {
  return {
    async analyze(payload) {
      validateAnalyzePayload(payload);

      const analysisId = crypto.randomUUID();
      const imageHash = hashDataUrl(payload.imageDataUrl);
      if (shouldSkipForLocalNoFood(payload)) {
        const response = createLocalNoFoodAnalysis(payload, analysisId, imageHash);
        recordScan(stores.scanHistory, response);
        return response;
      }

      const cacheKey = buildAnalysisCacheKey(payload, imageHash, config);
      const cached = payload.forceRefresh
        ? null
        : readAnalysisCache(stores.analysisCache, cacheKey, config.cacheTtlMs);

      const providerResult =
        cached ||
        (await analyzeWithConfiguredProvider(payload, config).then((result) => {
          writeAnalysisCache(stores.analysisCache, cacheKey, result);
          return result;
        }));

      let analysis = normalizeAnalysis(providerResult.raw, providerResult.model, providerResult.source);

      const visionPortion = payload.portionModel || payload.depthEstimation
        ? { portionModel: null, status: "provided" }
        : await inferVisionPortionModel(payload, analysis, config);

      analysis = applyPortionEstimation(analysis, {
        ...payload,
        portionModel: payload.portionModel || payload.depthEstimation || visionPortion.portionModel || null,
      });

      if (visionPortion.status && !["ok", "provided", "disabled", "no_components"].includes(visionPortion.status)) {
        analysis = {
          ...analysis,
          qualityFlags: [
            ...new Set([...(analysis.qualityFlags || []), `vision_portion_${visionPortion.status}`]),
          ],
        };
      } else if (
        visionPortion.status === "ok" &&
        visionPortion.portionModel &&
        analysis.portionEstimation?.method === "visual_prior"
      ) {
        analysis = {
          ...analysis,
          qualityFlags: [
            ...new Set([
              ...(analysis.qualityFlags || []),
              "vision_portion_shape_only",
              "metric_scale_missing",
            ]),
          ],
        };
      }

      analysis = await resolveNutrition(analysis, payload, { config, stores });

      const response = {
        ...analysis,
        analysisId,
        imageHash,
        cacheHit: Boolean(cached),
        pipelineVersion: PIPELINE_VERSION,
        resolverPriority: RESOLVER_PRIORITY,
      };

      recordScan(stores.scanHistory, response);
      return response;
    },
  };
}

function validateAnalyzePayload(payload) {
  if (!payload.imageDataUrl || !String(payload.imageDataUrl).startsWith("data:image/")) {
    const error = new Error("imageDataUrl is required and must be a data:image URL.");
    error.statusCode = 400;
    throw error;
  }
}

function shouldSkipForLocalNoFood(payload) {
  const signal = payload.localSignals || {};
  const hasLocalSignal =
    Object.prototype.hasOwnProperty.call(signal, "foodScore") ||
    Object.prototype.hasOwnProperty.call(signal, "foodEvidence") ||
    Object.prototype.hasOwnProperty.call(signal, "noFoodReason");
  const hasHint = String(payload.mealHint || "").trim().length > 2;
  const foodScore = Number(signal.foodScore || 0);
  const foodEvidence = Number(signal.foodEvidence || 0);
  const noFoodReason = String(signal.noFoodReason || "");
  const foodClassifier = signal.foodClassifier || {};
  const classifierLabel = String(foodClassifier.label || "");
  const classifierConfidence = Number(foodClassifier.confidence || 0);

  if (!hasLocalSignal) return false;
  if (hasHint || payload.forceAnalyze || payload.forceRefresh) return false;
  if (classifierLabel === "not_food" && classifierConfidence >= 0.75) return true;
  if (classifierLabel === "food" && classifierConfidence >= 0.75) return false;
  if (noFoodReason && foodScore < 0.52) return true;
  return foodScore < 0.34 && foodEvidence < 0.24;
}

function createLocalNoFoodAnalysis(payload, analysisId, imageHash) {
  const signal = payload.localSignals || {};
  return {
    source: "local-food-gate",
    model: "local-heuristic",
    label: "No food detected",
    confidence: 0.86,
    nutritionSource: "none",
    resolutionStatus: "local_no_food",
    estimatedFallback: false,
    qualityFlags: ["backend_vlm_skipped_by_local_gate"],
    calories: 0,
    calorieRange: [0, 0],
    analysisMode: "no_food",
    productClues: {
      brand: "",
      productName: "",
      visibleText: [],
      barcode: "",
    },
    nutritionLabel: {
      servingSizeText: "",
      servingGrams: 0,
      calories: 0,
      macros: { protein: 0, carbs: 0, fat: 0, fiber: 0 },
      confidence: 0,
    },
    components: [],
    portionGrams: 0,
    macros: { protein: 0, carbs: 0, fat: 0, fiber: 0 },
    items: [],
    hiddenCalorieRisks: [],
    questions: ["No food-like frame was captured."],
    notes: `Skipped VLM because local food evidence was low (${Number(signal.foodEvidence || 0).toFixed(2)}).`,
    analysisId,
    imageHash,
    cacheHit: false,
    pipelineVersion: PIPELINE_VERSION,
    resolverPriority: RESOLVER_PRIORITY,
  };
}

function buildAnalysisCacheKey(payload, imageHash, config) {
  return stableHash({
    pipelineVersion: PIPELINE_VERSION,
    provider: config.visionProvider,
    model: configuredVisionModel(payload, config),
    imageDetail: config.imageDetail,
    imageHash,
    mealHint: payload.mealHint || "",
    portion: payload.portion || "regular",
    hiddenAdds: Array.isArray(payload.hiddenAdds) ? [...payload.hiddenAdds].sort() : [],
    percentEaten: payload.percentEaten || 100,
    scaleReference: normalizeScaleReference(payload.scaleReference),
    foodRegions: normalizeFoodRegions(payload.foodRegions),
    plateContext: normalizePlateContext(payload.plateContext),
    portionModel: normalizePortionPayload(payload),
  });
}

function configuredVisionModel(payload, config) {
  return config.visionProvider === "nvidia" ? chooseNvidiaModel(payload, config) : config.openAiModel;
}

function normalizeScaleReference(scaleReference) {
  if (!scaleReference) return null;
  return {
    type: String(scaleReference.type || "credit_card"),
    pixelWidth: Math.round(Number(scaleReference.pixelWidth || 0)),
    pixelHeight: Math.round(Number(scaleReference.pixelHeight || 0)),
  };
}

function normalizeFoodRegions(foodRegions) {
  if (!Array.isArray(foodRegions)) return [];
  return foodRegions.slice(0, 12).map((region) => ({
    pixelArea: Math.round(Number(region?.pixelArea || 0)),
    bounds: region?.bounds
      ? {
          x: Math.round(Number(region.bounds.x || 0)),
          y: Math.round(Number(region.bounds.y || 0)),
          width: Math.round(Number(region.bounds.width || 0)),
          height: Math.round(Number(region.bounds.height || 0)),
        }
      : null,
  }));
}

function normalizePlateContext(plateContext) {
  if (!plateContext) return null;
  return {
    type: String(plateContext.type || ""),
    depth: String(plateContext.depth || ""),
  };
}

function readAnalysisCache(store, key, ttlMs) {
  const cache = store.read();
  const entry = cache.entries?.[key];
  if (!entry) return null;
  if (ttlMs && Date.now() - entry.updatedAt > ttlMs) return null;
  return entry.value;
}

function writeAnalysisCache(store, key, value) {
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

function recordScan(store, analysis) {
  store.update((data) => ({
    scans: [
      {
        analysisId: analysis.analysisId,
        createdAt: new Date().toISOString(),
        imageHash: analysis.imageHash,
        label: analysis.label,
        calories: analysis.calories,
        nutritionSource: analysis.nutritionSource,
        resolutionStatus: analysis.resolutionStatus,
        productClues: analysis.productClues,
        resolvedProduct: analysis.resolvedProduct || null,
      },
      ...(data.scans || []),
    ].slice(0, 200),
  }));
}

module.exports = {
  PIPELINE_VERSION,
  createAnalysisPipeline,
};
