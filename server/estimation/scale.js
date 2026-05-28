const REFERENCE_OBJECTS = Object.freeze({
  credit_card: { widthMm: 85.60, heightMm: 53.98, label: "Credit card / ID" },
  us_quarter: { diameterMm: 24.26, label: "US Quarter" },
  us_dollar: { widthMm: 155.96, heightMm: 66.29, label: "US Dollar bill" },
  driver_license: { widthMm: 85.60, heightMm: 53.98, label: "Driver license" },
});

function computeScale(referenceType, pixelWidth, pixelHeight) {
  const ref = REFERENCE_OBJECTS[referenceType];
  if (!ref || !pixelWidth || !pixelHeight) return null;

  const ratios = [];
  if (ref.widthMm && pixelWidth > 0) ratios.push(ref.widthMm / pixelWidth);
  if (ref.heightMm && pixelHeight > 0) ratios.push(ref.heightMm / pixelHeight);
  if (ref.diameterMm) {
    const avgPixels = (pixelWidth + pixelHeight) / 2;
    if (avgPixels > 0) ratios.push(ref.diameterMm / avgPixels);
  }
  if (!ratios.length) return null;

  const mmPerPixel = ratios.reduce((s, r) => s + r, 0) / ratios.length;
  return {
    referenceType,
    referenceLabel: ref.label,
    referenceMm: ref.widthMm ? { width: ref.widthMm, height: ref.heightMm } : { diameter: ref.diameterMm },
    pixelSize: { width: pixelWidth, height: pixelHeight },
    mmPerPixel,
    confidence: ratios.length > 2 ? 0.9 : ratios.length > 1 ? 0.85 : 0.75,
  };
}

function estimateFoodDimensions(foodPixelArea, foodPixelWidth, foodPixelHeight, scale) {
  if (!scale || !foodPixelArea) return null;

  const areaMm2 = foodPixelArea * scale.mmPerPixel * scale.mmPerPixel;
  const widthMm = foodPixelWidth ? foodPixelWidth * scale.mmPerPixel : Math.sqrt(areaMm2);
  const heightMm = foodPixelHeight ? foodPixelHeight * scale.mmPerPixel : Math.sqrt(areaMm2);

  return {
    areaMm2: Math.round(areaMm2),
    widthMm: Math.round(widthMm),
    heightMm: Math.round(heightMm),
    mmPerPixel: scale.mmPerPixel,
  };
}

module.exports = {
  REFERENCE_OBJECTS,
  computeScale,
  estimateFoodDimensions,
};
