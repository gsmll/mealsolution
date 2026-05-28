const { computeScale } = require("../estimation/scale");
const { estimateComponentGrams } = require("../estimation/volume");
const { getDensity } = require("../estimation/density");
const { toNumber, tokenize } = require("../lib/text");

const PORTION_MODEL_VERSION = "portion-model-2026-05-21-v1";
const PORTION_ANALYSIS_MODES = new Set(["visible_food", "menu_item", "meal_estimate"]);

function applyPortionEstimation(analysis, payload = {}) {
  const components = Array.isArray(analysis.components) ? analysis.components : [];
  if (!PORTION_ANALYSIS_MODES.has(analysis.analysisMode) || !components.length) {
    return analysis;
  }

  const depthResult = estimateFromDepthOrSegmentation(components, payload.portionModel || payload.depthEstimation);
  if (depthResult) return mergePortionResult(analysis, depthResult);

  const scaleResult = estimateFromScaleReference(components, payload);
  if (scaleResult) return mergePortionResult(analysis, scaleResult);

  return {
    ...analysis,
    portionEstimation: createVisualPriorResult(components),
    qualityFlags: [
      ...new Set([...(analysis.qualityFlags || []), "portion_visual_prior"]),
    ],
  };
}

function estimateFromDepthOrSegmentation(components, portionModel) {
  if (!portionModel || typeof portionModel !== "object") return null;
  const regions = Array.isArray(portionModel.regions)
    ? portionModel.regions
    : Array.isArray(portionModel.components)
      ? portionModel.components
      : [];
  if (!regions.length) return null;

  const scale = normalizeScale(portionModel.scale);
  const usableRegions = distributeDepthRegions(components, regions);
  const estimates = components.map((component, index) => {
    const region = matchRegion(component, usableRegions, index);
    if (!region) return fallbackComponent(component, "missing_depth_region");

    const explicitGrams = toNumber(region.estimatedGrams ?? region.grams, 0);
    if (explicitGrams > 0) {
      return estimatedComponent(component, explicitGrams, {
        method: "model_region_grams",
        confidence: confidence(region.confidence, 0.68),
        source: String(region.source || portionModel.source || "portion_model"),
      });
    }

    const volumeMl = volumeFromRegion(region, scale);
    if (volumeMl <= 0) return fallbackComponent(component, "missing_region_volume");

    const density = getDensity(component.name, component.preparation || "");
    return estimatedComponent(component, Math.round(volumeMl * density), {
      method: "depth_volume",
      volumeMl,
      density,
      confidence: confidence(region.confidence, 0.64),
      source: String(region.source || portionModel.source || "depth_segmentation"),
    });
  });

  if (!hasAnyEstimatedComponent(estimates)) return null;
  return createPortionResult({
    method: "depth_segmentation_volume",
    source: String(portionModel.source || "depth_segmentation"),
    confidence: averageConfidence(estimates, 0.62),
    components: estimates,
    missingSignals: missingSignals(estimates),
  });
}

function estimateFromScaleReference(components, payload) {
  const scaleRef = payload.scaleReference || {};
  const scale = computeScale(
    scaleRef.type || "credit_card",
    scaleRef.pixelWidth || 0,
    scaleRef.pixelHeight || 0,
  );
  if (!scale) return null;

  const regions = distributeFoodRegions(components, payload.foodRegions || []);
  if (!regions.length) return null;

  const arComponents = components.map((component, index) => ({
    name: component.name,
    portionGrams: component.portionGrams || 0,
    preparation: component.preparation || "",
    pixelArea: regions[index]?.pixelArea || 0,
  }));
  const arResult = estimateComponentGrams(arComponents, scale, payload.plateContext || {});
  if (!arResult || !Array.isArray(arResult.components) || !arResult.components.length) return null;

  const estimates = arResult.components.map((estimate, index) => {
    const component = components[index];
    if (estimate.method !== "ar_volume") return fallbackComponent(component, "missing_food_region");
    return estimatedComponent(component, estimate.estimatedGrams, {
      method: "scale_reference_volume",
      volumeMl: estimate.volumeMl,
      density: estimate.density,
      confidence: scale.confidence,
      source: scale.referenceType,
      pixelArea: estimate.pixelArea,
    });
  });

  if (!hasAnyEstimatedComponent(estimates)) return null;
  return createPortionResult({
    method: "scale_reference_volume",
    source: scale.referenceType,
    confidence: averageConfidence(estimates, scale.confidence),
    scale,
    components: estimates,
    missingSignals: missingSignals(estimates),
  });
}

function mergePortionResult(analysis, result) {
  const components = Array.isArray(analysis.components) ? analysis.components : [];
  const updatedComponents = components.map((component, index) => {
    const estimate = result.components[index];
    if (!estimate || !estimate.estimated || estimate.estimatedGrams <= 0) return component;
    return {
      ...component,
      portionGrams: estimate.estimatedGrams,
      portionMethod: estimate.method,
      portionConfidence: estimate.confidence,
    };
  });
  const totalGrams = updatedComponents.reduce(
    (sum, component) => sum + Math.max(0, Number(component.portionGrams || 0)),
    0,
  );

  return {
    ...analysis,
    source: `${analysis.source}+portion`,
    components: updatedComponents,
    portionGrams: totalGrams || analysis.portionGrams,
    portionEstimation: result,
    qualityFlags: [
      ...new Set([
        ...(analysis.qualityFlags || []),
        "portion_model",
        result.method,
      ]),
    ],
    notes: appendSentence(
      analysis.notes,
      result.method === "scale_reference_volume"
        ? "Portions estimated from reference-object scale, visible food regions, and density priors."
        : "Portions estimated from segmentation/depth volume and density priors.",
    ),
  };
}

function createVisualPriorResult(components) {
  return createPortionResult({
    method: "visual_prior",
    source: "vlm_component_grams",
    confidence: 0.38,
    components: components.map((component) => ({
      name: component.name,
      originalGrams: Math.round(toNumber(component.portionGrams, 0)),
      estimatedGrams: Math.round(toNumber(component.portionGrams, 0)),
      estimated: false,
      method: "visual_prior",
      confidence: component.confidence || 0.38,
    })),
    missingSignals: ["segmentation", "metric_depth_or_scale"],
  });
}

function createPortionResult({ method, source, confidence: resultConfidence, scale, components, missingSignals: missing }) {
  return {
    version: PORTION_MODEL_VERSION,
    method,
    source,
    confidence: Math.round(confidence(resultConfidence, 0.5) * 100) / 100,
    scale: scale ? compactScale(scale) : null,
    components: components.map(compactPortionComponent),
    missingSignals: missing || [],
  };
}

function compactScale(scale) {
  return {
    referenceType: scale.referenceType,
    mmPerPixel: Math.round(scale.mmPerPixel * 10000) / 10000,
    confidence: Math.round(scale.confidence * 100) / 100,
  };
}

function compactPortionComponent(component) {
  return {
    name: component.name,
    originalGrams: Math.round(toNumber(component.originalGrams, 0)),
    estimatedGrams: Math.round(toNumber(component.estimatedGrams, 0)),
    estimated: Boolean(component.estimated),
    method: component.method,
    confidence: Math.round(confidence(component.confidence, 0.5) * 100) / 100,
    volumeMl: component.volumeMl ? Math.round(component.volumeMl) : 0,
    density: component.density ? Math.round(component.density * 100) / 100 : 0,
    pixelArea: component.pixelArea ? Math.round(component.pixelArea) : 0,
    source: component.source || "",
  };
}

function estimatedComponent(component, grams, extra = {}) {
  return {
    name: component.name,
    originalGrams: Math.round(toNumber(component.portionGrams, 0)),
    estimatedGrams: Math.max(1, Math.round(grams)),
    estimated: true,
    method: extra.method || "portion_model",
    confidence: confidence(extra.confidence, component.confidence || 0.5),
    volumeMl: extra.volumeMl || 0,
    density: extra.density || 0,
    pixelArea: extra.pixelArea || 0,
    source: extra.source || "",
  };
}

function fallbackComponent(component, method) {
  return {
    name: component.name,
    originalGrams: Math.round(toNumber(component.portionGrams, 0)),
    estimatedGrams: Math.round(toNumber(component.portionGrams, 0)),
    estimated: false,
    method,
    confidence: component.confidence || 0.35,
  };
}

function volumeFromRegion(region, scale) {
  const volumeMl = toNumber(region.volumeMl, 0);
  if (volumeMl > 0) return volumeMl;

  const areaMm2 = toNumber(region.areaMm2, 0);
  const depthMm = toNumber(region.depthMm ?? region.meanDepthMm ?? region.heightMm, 0);
  if (areaMm2 > 0 && depthMm > 0) return areaMm2 * depthMm / 1000;

  const pixelArea = toNumber(region.pixelArea, 0);
  const mmPerPixel = toNumber(region.mmPerPixel, scale?.mmPerPixel || 0);
  if (pixelArea > 0 && mmPerPixel > 0 && depthMm > 0) {
    return pixelArea * mmPerPixel * mmPerPixel * depthMm / 1000;
  }

  return 0;
}

function normalizeScale(scale) {
  if (!scale) return null;
  const mmPerPixel = toNumber(scale.mmPerPixel, 0);
  if (mmPerPixel <= 0) return null;
  return {
    mmPerPixel,
    confidence: confidence(scale.confidence, 0.62),
  };
}

function matchRegion(component, regions, index) {
  const direct = regions[index];
  const componentTokens = coreFoodTokens(component.name);
  const named = regions.find((region) => {
    const name = String(region.name || region.componentName || region.label || "");
    if (!name) return false;
    const regionTokens = coreFoodTokens(name);
    return [...regionTokens].some((token) => componentTokens.has(token));
  });
  return named || direct || null;
}

function coreFoodTokens(value) {
  const generic = new Set([
    "food",
    "meal",
    "item",
    "portion",
    "piece",
    "pieces",
    "slice",
    "slices",
    "sauce",
    "dip",
    "side",
    "raw",
    "cooked",
    "grilled",
    "fried",
    "baked",
    "steamed",
  ]);
  const core = tokenize(value).filter((token) => !generic.has(token));
  return new Set(core.length ? core : tokenize(value));
}

function distributeFoodRegions(components, foodRegions) {
  if (!Array.isArray(foodRegions) || !foodRegions.length) return [];
  if (foodRegions.length !== 1 || components.length <= 1) return foodRegions;

  const totalArea = Number(foodRegions[0]?.pixelArea || 0);
  if (totalArea <= 0) return [];

  const totalOriginalGrams = components.reduce(
    (sum, component) => sum + Math.max(0, Number(component.portionGrams || 0)),
    0,
  );

  return components.map((component) => {
    const originalGrams = Math.max(0, Number(component.portionGrams || 0));
    const share = totalOriginalGrams > 0 ? originalGrams / totalOriginalGrams : 1 / components.length;
    return {
      ...foodRegions[0],
      pixelArea: Math.round(totalArea * share),
    };
  });
}

function distributeDepthRegions(components, regions) {
  if (!Array.isArray(regions) || !regions.length) return [];
  if (regions.length !== 1 || components.length <= 1) return regions;

  const region = regions[0];
  const totalOriginalGrams = components.reduce(
    (sum, component) => sum + Math.max(0, Number(component.portionGrams || 0)),
    0,
  );

  return components.map((component) => {
    const originalGrams = Math.max(0, Number(component.portionGrams || 0));
    const share = totalOriginalGrams > 0 ? originalGrams / totalOriginalGrams : 1 / components.length;
    return {
      ...region,
      name: component.name,
      pixelArea: Math.round(toNumber(region.pixelArea, 0) * share),
      areaMm2: Math.round(toNumber(region.areaMm2, 0) * share),
      volumeMl: Math.round(toNumber(region.volumeMl, 0) * share),
    };
  });
}

function normalizePortionPayload(payload) {
  const portionModel = payload.portionModel || payload.depthEstimation || null;
  if (!portionModel) return null;
  const regions = Array.isArray(portionModel.regions)
    ? portionModel.regions
    : Array.isArray(portionModel.components)
      ? portionModel.components
      : [];
  return {
    source: String(portionModel.source || ""),
    scale: normalizeScale(portionModel.scale),
    regions: regions.slice(0, 16).map((region) => ({
      name: String(region.name || region.componentName || region.label || ""),
      pixelArea: Math.round(toNumber(region.pixelArea, 0)),
      areaMm2: Math.round(toNumber(region.areaMm2, 0)),
      depthMm: Math.round(toNumber(region.depthMm ?? region.meanDepthMm ?? region.heightMm, 0)),
      volumeMl: Math.round(toNumber(region.volumeMl, 0)),
      grams: Math.round(toNumber(region.grams ?? region.estimatedGrams, 0)),
      confidence: Math.round(confidence(region.confidence, 0) * 100) / 100,
    })),
  };
}

function hasAnyEstimatedComponent(components) {
  return components.some((component) => component.estimated && component.estimatedGrams > 0);
}

function missingSignals(components) {
  const missing = new Set();
  for (const component of components) {
    if (!component.estimated) missing.add(component.method || "missing_component_region");
  }
  return [...missing];
}

function averageConfidence(components, fallback) {
  const values = components.filter((component) => component.estimated).map((component) => component.confidence);
  if (!values.length) return fallback;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function confidence(value, fallback) {
  const number = toNumber(value, fallback);
  return Math.max(0, Math.min(1, number));
}

function appendSentence(text, sentence) {
  const existing = String(text || "").trim();
  if (!existing) return sentence;
  return `${existing}${existing.endsWith(".") ? "" : "."} ${sentence}`;
}

module.exports = {
  PORTION_MODEL_VERSION,
  applyPortionEstimation,
  normalizePortionPayload,
};
