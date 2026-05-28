const path = require("path");
const fixtures = require("./resolver-fixtures.json");
const { buildConfig, loadEnvFile } = require("../lib/env");
const { createStores } = require("../lib/jsonStore");
const { resolveNutrition } = require("../resolvers/productResolver");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

async function main() {
  const config = buildConfig();
  const stores = createStores(path.resolve(__dirname, "..", "data"));
  let failures = 0;
  const scored = [];

  for (const fixture of fixtures) {
    const payload = {
      percentEaten: 100,
      hiddenAdds: [],
      ...(fixture.payload || {}),
    };
    const result = await resolveNutrition(
      fixture.analysis,
      payload,
      { config, stores },
    );
    const pass = fixturePasses(fixture.expected, result);
    if (!pass) failures++;
    const accuracy = calorieAccuracy(fixture.expected, result);
    if (accuracy) scored.push(accuracy);
    console.log(
      `${pass ? "PASS" : "FAIL"} ${fixture.name}: ${result.nutritionSource} ` +
        `${result.calories} kcal (${result.resolutionStatus})${accuracy ? `, error ${accuracy.absError} kcal / ${accuracy.percentError}%` : ""}`,
    );
  }

  if (scored.length) {
    const mae = scored.reduce((sum, item) => sum + item.absError, 0) / scored.length;
    const mape = scored.reduce((sum, item) => sum + item.percentError, 0) / scored.length;
    console.log(`SUMMARY scored=${scored.length} MAE=${mae.toFixed(1)} kcal MAPE=${mape.toFixed(1)}%`);
  }

  if (failures) process.exitCode = 1;
}

function fixturePasses(expected, result) {
  if (expected.allowFallback && result.estimatedFallback) return true;
  if (expected.nutritionSource && result.nutritionSource !== expected.nutritionSource) return false;
  if (
    expected.nutritionSourceOneOf &&
    !expected.nutritionSourceOneOf.includes(result.nutritionSource)
  ) {
    return false;
  }
  if (expected.calories) {
    const tolerance = expected.toleranceCalories ?? Math.max(5, expected.calories * (expected.tolerancePercent ?? 0) / 100);
    if (Math.abs(Number(result.calories) - expected.calories) > tolerance) return false;
  }
  return true;
}

function calorieAccuracy(expected, result) {
  if (!expected.calories) return null;
  const absError = Math.abs(Number(result.calories) - expected.calories);
  return {
    absError: Math.round(absError),
    percentError: Math.round((absError / expected.calories) * 1000) / 10,
  };
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
