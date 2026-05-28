const assert = require("assert");
const { applyPortionEstimation } = require("../portion/portionModel");

function main() {
  testDepthVolumePayload();
  testSingleMealRegionDistribution();
  testScaleReferencePayload();
  testVisualPriorFallback();
  console.log("PASS portion model eval");
}

function testSingleMealRegionDistribution() {
  const analysis = visibleAnalysis([
    { name: "rice", portionGrams: 180, preparation: "cooked", confidence: 0.8 },
    { name: "chicken", portionGrams: 120, preparation: "grilled", confidence: 0.8 },
  ]);
  const result = applyPortionEstimation(analysis, {
    portionModel: {
      source: "sam2+depth_anything_v2",
      regions: [
        { name: "visible meal", volumeMl: 500, confidence: 0.66 },
      ],
    },
  });

  assert.equal(result.portionEstimation.method, "depth_segmentation_volume");
  assert(result.components[0].portionGrams > result.components[1].portionGrams);
  assert.equal(result.portionEstimation.components.length, 2);
}

function testDepthVolumePayload() {
  const analysis = visibleAnalysis([
    { name: "almonds", portionGrams: 30, preparation: "raw", confidence: 0.8 },
    { name: "apple", portionGrams: 150, preparation: "raw", confidence: 0.8 },
  ]);
  const result = applyPortionEstimation(analysis, {
    portionModel: {
      source: "depth_anything_v2+sam2",
      regions: [
        { name: "almonds", volumeMl: 100, confidence: 0.72 },
        { name: "apple", volumeMl: 210, confidence: 0.72 },
      ],
    },
  });

  assert.equal(result.portionEstimation.method, "depth_segmentation_volume");
  assert.equal(result.components[0].portionGrams, 60);
  assert.equal(result.components[1].portionGrams, 168);
  assert(result.qualityFlags.includes("portion_model"));
}

function testScaleReferencePayload() {
  const analysis = visibleAnalysis([
    { name: "rice", portionGrams: 180, preparation: "cooked", confidence: 0.8 },
    { name: "chicken", portionGrams: 140, preparation: "grilled", confidence: 0.8 },
  ]);
  const result = applyPortionEstimation(analysis, {
    scaleReference: { type: "credit_card", pixelWidth: 856, pixelHeight: 540 },
    foodRegions: [
      { pixelArea: 350000, bounds: { x: 0, y: 0, width: 700, height: 500 } },
      { pixelArea: 220000, bounds: { x: 700, y: 0, width: 500, height: 440 } },
    ],
    plateContext: { type: "plate", depth: "shallow" },
  });

  assert.equal(result.portionEstimation.method, "scale_reference_volume");
  assert(result.components[0].portionGrams > 0);
  assert(result.components[1].portionGrams > 0);
}

function testVisualPriorFallback() {
  const analysis = visibleAnalysis([
    { name: "pasta", portionGrams: 180, preparation: "cooked", confidence: 0.8 },
  ]);
  const result = applyPortionEstimation(analysis, {});

  assert.equal(result.portionEstimation.method, "visual_prior");
  assert.equal(result.components[0].portionGrams, 180);
  assert(result.qualityFlags.includes("portion_visual_prior"));
}

function visibleAnalysis(components) {
  return {
    source: "test",
    label: "test meal",
    analysisMode: "visible_food",
    qualityFlags: [],
    notes: "",
    components,
  };
}

main();
