const path = require("path");
const { buildConfig, loadEnvFile } = require("../lib/env");
const { createStores } = require("../lib/jsonStore");
const { createAnalysisPipeline } = require("../pipeline/analyze");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

async function main() {
  const pipeline = createAnalysisPipeline(buildConfig(), createStores(path.resolve(__dirname, "..", "data")));
  const result = await pipeline.analyze({
    imageDataUrl: "data:image/jpeg;base64,AAAA",
    mealHint: "",
    portion: "regular",
    hiddenAdds: [],
    percentEaten: 100,
    localSignals: {
      foodScore: 0.12,
      foodEvidence: 0.08,
      noFoodReason: "neutral surface",
      warmRatio: 0.01,
      textureScore: 0.04,
      plateRatio: 0.7,
    },
  });

  const pass = result.resolutionStatus === "local_no_food" && result.source === "local-food-gate";
  console.log(`${pass ? "PASS" : "FAIL"} no-food local gate: ${result.source} ${result.resolutionStatus}`);
  if (!pass) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
