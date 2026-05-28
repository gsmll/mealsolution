const { estimateGramsFromVolume } = require("./density");

function estimateVolumeFrom2D(foodPixelArea, foodPixelWidth, foodPixelHeight, scale, plateContext = {}) {
  if (!foodPixelArea || !scale) return null;

  const areaMm2 = foodPixelArea * scale.mmPerPixel * scale.mmPerPixel;
  const widthMm = (foodPixelWidth || Math.sqrt(foodPixelArea)) * scale.mmPerPixel;
  const heightMm = (foodPixelHeight || Math.sqrt(foodPixelArea)) * scale.mmPerPixel;

  let depthMm;
  if (plateContext.type === "bowl" || plateContext.depth === "deep") {
    depthMm = Math.min(widthMm, heightMm) * 0.65;
  } else if (plateContext.type === "plate" || plateContext.depth === "shallow") {
    depthMm = Math.min(widthMm, heightMm) * 0.25;
  } else {
    depthMm = Math.min(widthMm, heightMm) * 0.35;
  }

  const volumeMl = areaMm2 * depthMm / 1000;

  return {
    areaMm2: Math.round(areaMm2),
    widthMm: Math.round(widthMm),
    heightMm: Math.round(heightMm),
    depthMm: Math.round(depthMm),
    volumeMl: Math.round(volumeMl),
    mmPerPixel: scale.mmPerPixel,
  };
}

function estimateComponentGrams(components, scale, plateContext = {}) {
  if (!scale || !components || !components.length) return null;

  const estimated = [];
  let totalEstimatedGrams = 0;
  let totalComponentArea = 0;

  for (const component of components) {
    const pixelArea = component.pixelArea || 0;
    if (pixelArea > 0) totalComponentArea += pixelArea;
  }

  for (const component of components) {
    const pixelArea = component.pixelArea || 0;
    if (pixelArea <= 0) {
      estimated.push({
        name: component.name,
        originalGrams: component.portionGrams || 0,
        estimatedGrams: component.portionGrams || 0,
        volumeMl: 0,
        density: 0,
        method: "vlm_fallback",
      });
      continue;
    }

    const proportionOfPlate = totalComponentArea > 0 ? pixelArea / totalComponentArea : 1 / components.length;
    const volume = estimateVolumeFrom2D(pixelArea, null, null, scale, plateContext);
    if (!volume) {
      estimated.push({
        name: component.name,
        originalGrams: component.portionGrams || 0,
        estimatedGrams: component.portionGrams || 0,
        method: "vlm_fallback",
      });
      continue;
    }

    const componentVolumeMl = volume.volumeMl;
    const grams = estimateGramsFromVolume(componentVolumeMl, component.name, component.preparation || "");
    totalEstimatedGrams += grams;

    estimated.push({
      name: component.name,
      originalGrams: component.portionGrams || 0,
      estimatedGrams: grams,
      volumeMl: Math.round(componentVolumeMl),
      density: Math.round(grams / Math.max(1, componentVolumeMl) * 100) / 100,
      pixelArea,
      proportionOfPlate: Math.round(proportionOfPlate * 100),
      method: "ar_volume",
    });
  }

  return { components: estimated, totalGrams: totalEstimatedGrams };
}

module.exports = {
  estimateVolumeFrom2D,
  estimateComponentGrams,
};
