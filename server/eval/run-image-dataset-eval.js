const fs = require("fs");
const path = require("path");
const { buildConfig, loadEnvFile } = require("../lib/env");
const { createStores } = require("../lib/jsonStore");
const { normalizeAnalysis } = require("../extraction/normalize");
const { createAnalysisPipeline } = require("../pipeline/analyze");
const { resolveNutrition } = require("../resolvers/productResolver");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

const DATASET = "sunli1201/food-nutrients";
const CONFIG = "default";
const SPLIT = "test";
const repoBaseUrl = `https://huggingface.co/datasets/${DATASET}/resolve/main`;
const sample = numberArg("--sample", 5);
const offset = numberArg("--offset", 700);
const minCalories = numberArg("--min-calories", 0);
const dryRun = process.argv.includes("--dry-run");
const useCache = process.argv.includes("--use-cache");
const randomSample = process.argv.includes("--random");
const seed = numberArg("--seed", 20260521);
const fromResults = argValue("--from-results", "");
const renormalizeResults = process.argv.includes("--renormalize-results");
const outPath = path.resolve(__dirname, "image-dataset-results.json");

async function main() {
  if (fromResults) {
    const replay = JSON.parse(fs.readFileSync(path.resolve(fromResults), "utf8"));
    let results = Array.isArray(replay.results) ? replay.results : [];
    if (!results.length) throw new Error(`No results found in ${fromResults}`);
    if (renormalizeResults) {
      results = await replayThroughCurrentResolver(results);
    }
    const summary = summarize(results);
    console.log(
      `REPLAY ${fromResults}${renormalizeResults ? " current-resolver" : ""} ` +
        `n=${summary.count} MAE=${summary.primary.calorieMae} kcal ` +
        `MAPE=${summary.primary.calorieMape}% MAPE>=50=${summary.primary.calorieMapeAtLeast50}% ` +
        `MAPE>=100=${summary.primary.calorieMapeAtLeast100}%`,
    );
    printWorstResults(results);
    return;
  }

  const rows = minCalories > 0 || randomSample
    ? await fetchMetadataRows(0, Infinity)
    : await fetchMetadataRows(offset, sample);
  let normalized = rows.map(normalizeFoodNutrientsRow).filter(Boolean);
  if (minCalories > 0) {
    normalized = normalized.filter((row) => row.expected.calories >= minCalories);
  }
  if (randomSample) {
    normalized = shuffle(normalized, seed);
  }
  normalized = normalized.slice(offset, offset + sample);

  if (!normalized.length) {
    throw new Error("No usable rows returned from the dataset viewer API.");
  }

  console.log(
    `DATASET ${DATASET} rows=${normalized.length} offset=${offset}` +
      `${minCalories > 0 ? ` minCalories=${minCalories}` : ""}` +
      `${randomSample ? ` random seed=${seed}` : ""}`,
  );
  if (dryRun) {
    normalized.forEach((row) => {
      console.log(`ROW ${row.id}: ${Math.round(row.expected.calories)} kcal image=${Boolean(row.imageUrl)}`);
    });
    return;
  }

  const config = buildConfig();
  const stores = createStores(path.resolve(__dirname, "..", "data"));
  const pipeline = createAnalysisPipeline(config, stores);
  const results = [];

  for (const row of normalized) {
    let analysis;
    try {
      const imageDataUrl = await fetchImageDataUrl(row.imageUrl);
      analysis = await pipeline.analyze({
        imageDataUrl,
        mealHint: "",
        portion: "regular",
        hiddenAdds: [],
        percentEaten: 100,
        forceRefresh: !useCache,
        forceAnalyze: true,
        datasetContext: {
          dataset: DATASET,
          id: row.id,
        },
      });
    } catch (error) {
      analysis = createErrorAnalysis(error);
    }
    const metrics = compare(row.expected, analysis);
    results.push({ row, analysis: compactAnalysis(analysis), metrics });
    console.log(
      `${row.id}: expected ${Math.round(row.expected.calories)} kcal, got ${analysis.calories} kcal ` +
        `${analysis.nutritionSource}/${analysis.resolutionStatus}, error ${metrics.calorieAbsError} kcal (${metrics.caloriePctError}%)`,
    );
  }

  const summary = summarize(results);
  fs.writeFileSync(outPath, `${JSON.stringify({ dataset: DATASET, offset, sample, summary, results }, null, 2)}\n`);
  console.log(
    `SUMMARY n=${summary.count} MAE=${summary.primary.calorieMae} kcal ` +
      `MAPE=${summary.primary.calorieMape}% MAPE>=50=${summary.primary.calorieMapeAtLeast50}% ` +
      `MAPE>=100=${summary.primary.calorieMapeAtLeast100}%`,
  );
  printWorstResults(results);
  console.log(`WROTE ${outPath}`);
}

async function replayThroughCurrentResolver(results) {
  const config = buildConfig();
  const stores = createStores(path.resolve(__dirname, "..", "data"));
  const output = [];

  for (const result of results) {
    const analysis = result.analysis.resolutionStatus === "eval_error"
      ? result.analysis
      : await reResolveAnalysis(result.analysis, config, stores);
    output.push({
      ...result,
      analysis: compactAnalysis(analysis),
      metrics: compare(result.row.expected, analysis),
    });
  }

  return output;
}

async function reResolveAnalysis(savedAnalysis, config, stores) {
  const raw = {
    label: savedAnalysis.label,
    analysisMode: savedAnalysis.analysisMode,
    confidence: savedAnalysis.confidence,
    calories: savedAnalysis.calories,
    macros: savedAnalysis.macros,
    components: savedAnalysis.components,
    items: savedAnalysis.items,
  };
  const normalized = normalizeAnalysis(raw, "replay", "replay");
  return resolveNutrition(
    normalized,
    { hiddenAdds: [], percentEaten: 100, portion: "regular" },
    { config, stores },
  );
}

async function fetchMetadataRows(rowOffset, length) {
  const url = `${repoBaseUrl}/metadata.jsonl`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Dataset metadata request failed (${response.status}).`);
  const lines = (await response.text()).trim().split(/\r?\n/);
  if (!Number.isFinite(length)) return lines.slice(rowOffset).map((line) => ({ row: JSON.parse(line) }));
  return lines.slice(rowOffset, rowOffset + length).map((line) => ({ row: JSON.parse(line) }));
}

function normalizeFoodNutrientsRow(entry) {
  const row = entry.row || {};
  const imageUrl = imageUrlFromRow(row);
  const totalCalories = numberField(row, ["total_calories", "calories"]);
  const totalMass = numberField(row, ["total_mass", "mass"]);
  const totalFat = numberField(row, ["total_fat", "fat"]);
  const totalCarb = numberField(row, ["total_carb", "carb", "carbs"]);
  const totalProtein = numberField(row, ["total_protein", "protein"]);
  if (!imageUrl || !Number.isFinite(totalCalories)) return null;

  return {
    id: String(row.id || entry.row_idx || ""),
    imageUrl,
    expected: {
      calories: totalCalories,
      mass: totalMass,
      fat: totalFat,
      carbs: totalCarb,
      protein: totalProtein,
    },
    ingredients: row.ingredients || [],
  };
}

function createErrorAnalysis(error) {
  return {
    label: "eval_error",
    calories: 0,
    calorieRange: [0, 0],
    macros: { protein: 0, carbs: 0, fat: 0, fiber: 0 },
    nutritionSource: "eval_error",
    resolutionStatus: "eval_error",
    analysisMode: "error",
    confidence: 0,
    qualityFlags: ["eval_runtime_error"],
    resolvedProduct: null,
    components: [],
    items: [],
    notes: error.message,
  };
}

function imageUrlFromRow(row) {
  if (row.file_name) return `${repoBaseUrl}/${row.file_name.replace(/\\/g, "/")}`;
  const image = row.image;
  if (typeof image === "string") return image;
  if (image?.src) return image.src;
  if (image?.url) return image.url;
  if (image?.path && /^https?:\/\//.test(image.path)) return image.path;
  return "";
}

function numberField(row, names) {
  for (const name of names) {
    const value = Number(row[name]);
    if (Number.isFinite(value)) return value;
  }
  return NaN;
}

async function fetchImageDataUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Image fetch failed (${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get("content-type") || "image/jpeg";
  return `data:${type};base64,${bytes.toString("base64")}`;
}

function compare(expected, analysis) {
  const calTrue = expected.calories || 0;
  const calPred = Number(analysis.calories || 0);
  const calorieAbsError = Math.round(Math.abs(calPred - calTrue));
  const caloriePctError = calTrue ? Math.round((calorieAbsError / calTrue) * 1000) / 10 : 0;

  const macroErrors = {};
  const macroNames = ["protein", "carbs", "fat", "fiber"];
  for (const name of macroNames) {
    const trueVal = expected[name] || 0;
    const predVal = Number(analysis.macros?.[name] || 0);
    const absErr = Math.round(Math.abs(predVal - trueVal) * 10) / 10;
    const pctErr = trueVal ? Math.round((absErr / trueVal) * 1000) / 10 : 0;
    macroErrors[name] = { absError: absErr, pctError: pctErr };
  }

  const massTrue = expected.mass || 0;
  const massPred = analysis.portionGrams || 0;
  const portionAbsError = massTrue ? Math.round(Math.abs(massPred - massTrue)) : 0;
  const portionPctError = massTrue ? Math.round((portionAbsError / massTrue) * 1000) / 10 : 0;

  return { calorieAbsError, caloriePctError, macroErrors, portionAbsError, portionPctError };
}

function computeMacroWMAPE(macroErrors) {
  const names = ["protein", "carbs", "fat", "fiber"];
  const weights = [1, 1, 1, 0.5];
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < names.length; i++) {
    const pct = macroErrors[names[i]]?.pctError;
    if (Number.isFinite(pct)) {
      weightedSum += pct * weights[i];
      weightTotal += weights[i];
    }
  }
  return weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 10) / 10 : 0;
}

function compactAnalysis(analysis) {
  return {
    label: analysis.label,
    calories: analysis.calories,
    calorieRange: analysis.calorieRange,
    macros: analysis.macros,
    nutritionSource: analysis.nutritionSource,
    resolutionStatus: analysis.resolutionStatus,
    analysisMode: analysis.analysisMode,
    confidence: analysis.confidence,
    qualityFlags: analysis.qualityFlags,
    resolvedProduct: analysis.resolvedProduct || null,
    portionEstimation: analysis.portionEstimation || null,
    components: (analysis.components || []).map((c) => ({
      name: c.name,
      portionGrams: c.portionGrams,
      confidence: c.confidence,
      boundingBox: c.boundingBox || null,
    })),
    items: (analysis.items || []).map((i) => ({
      name: i.name,
      portionGrams: i.portionGrams,
      calories: i.calories,
      confidence: i.confidence,
    })),
    notes: analysis.notes,
  };
}

function summarize(results) {
  const calErrors = results.map((r) => r.metrics.calorieAbsError);
  const calPcts = results.map((r) => r.metrics.caloriePctError);
  const atLeast50 = results.filter((r) => r.row.expected.calories >= 50);
  const atLeast100 = results.filter((r) => r.row.expected.calories >= 100);

  const calMae = round1(avg(calErrors));
  const calMape = round1(avg(calPcts));
  const calMedAE = round1(median(calErrors));
  const calMedAPE = round1(median(calPcts));
  const calorieMapeAtLeast50 = round1(avg(atLeast50.map((r) => r.metrics.caloriePctError)));
  const calorieMapeAtLeast100 = round1(avg(atLeast100.map((r) => r.metrics.caloriePctError)));

  const wmapes = results.map((r) => computeMacroWMAPE(r.metrics.macroErrors));
  const macroWMAPE = round1(avg(wmapes));

  const hit10 = results.filter((r) => r.metrics.caloriePctError <= 10).length;
  const hit20 = results.filter((r) => r.metrics.caloriePctError <= 20).length;

  const byStatus = stratifiedMetrics(results, (r) => r.analysis.resolutionStatus);
  const bySource = stratifiedMetrics(results, (r) => r.analysis.nutritionSource);
  const byMode = stratifiedMetrics(results, (r) => r.analysis.analysisMode);
  const byQuartile = calorieQuartileMetrics(results);

  const coverage = {
    dbMatchRate: pctOf(results, (r) =>
      ["openfoodfacts", "verified_product_match", "usda_fdc_component_estimate",
       "verified_visible_label", "verified_restaurant_menu_match"].includes(r.analysis.resolutionStatus)),
    genericRate: pctOf(results, (r) =>
      r.analysis.resolutionStatus === "generic_ingredient_estimate"),
    fallbackRate: pctOf(results, (r) =>
      ["unverified_estimate", "vlm_estimate", "resolver_error_estimate"].includes(r.analysis.resolutionStatus)),
  };

  const qualityFlagSummary = {};
  for (const r of results) {
    for (const flag of (r.analysis.qualityFlags || [])) {
      qualityFlagSummary[flag] = (qualityFlagSummary[flag] || 0) + 1;
    }
  }

  return {
    count: results.length,
    primary: {
      calorieMae: calMae,
      calorieMape: calMape,
      calorieMedAE: calMedAE,
      calorieMedAPE: calMedAPE,
      calorieMapeAtLeast50,
      calorieMapeAtLeast100,
      macroWMAPE,
    },
    coverage,
    hitRates: { within10pct: hit10, within20pct: hit20, total: results.length },
    byStatus: Object.fromEntries(Object.entries(byStatus).sort((a, b) => b[1].count - a[1].count)),
    bySource: Object.fromEntries(Object.entries(bySource).sort((a, b) => b[1].count - a[1].count)),
    byMode,
    byCalorieQuartile: byQuartile,
    qualityFlags: qualityFlagSummary,
  };
}

function printWorstResults(results, limit = 8) {
  const worst = [...results]
    .sort((a, b) => b.metrics.caloriePctError - a.metrics.caloriePctError)
    .slice(0, limit);

  for (const result of worst) {
    console.log(
      `MISS ${result.row.id}: expected=${Math.round(result.row.expected.calories)} ` +
        `pred=${result.analysis.calories} ape=${result.metrics.caloriePctError}% ` +
        `portionErr=${result.metrics.portionPctError}% ` +
        `status=${result.analysis.resolutionStatus}`,
    );
  }
}

function stratifiedMetrics(results, keyFn) {
  const groups = {};
  for (const r of results) {
    const key = keyFn(r) || "unknown";
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  }
  const output = {};
  for (const [key, group] of Object.entries(groups)) {
    const calErrors = group.map((r) => r.metrics.calorieAbsError);
    const calPcts = group.map((r) => r.metrics.caloriePctError);
    const wmapes = group.map((r) => computeMacroWMAPE(r.metrics.macroErrors));
    output[key] = {
      count: group.length,
      calorieMae: round1(avg(calErrors)),
      calorieMape: round1(avg(calPcts)),
      calorieMedAE: round1(median(calErrors)),
      macroWMAPE: round1(avg(wmapes)),
      hit10pct: group.filter((r) => r.metrics.caloriePctError <= 10).length,
    };
  }
  return output;
}

function calorieQuartileMetrics(results) {
  const sorted = [...results].sort((a, b) => a.row.expected.calories - b.row.expected.calories);
  const n = sorted.length;
  if (n < 4) return [{
    label: "all", count: n,
    calorieMae: round1(avg(sorted.map((r) => r.metrics.calorieAbsError))),
    calorieMape: round1(avg(sorted.map((r) => r.metrics.caloriePctError))),
  }];
  const qSize = Math.ceil(n / 4);
  const quartiles = [];
  for (let i = 0; i < 4; i++) {
    const slice = sorted.slice(i * qSize, Math.min((i + 1) * qSize, n));
    if (!slice.length) continue;
    const minCal = Math.round(slice[0].row.expected.calories);
    const maxCal = Math.round(slice[slice.length - 1].row.expected.calories);
    quartiles.push({
      label: `Q${i + 1} (${minCal}-${maxCal} kcal)`,
      count: slice.length,
      calorieMae: round1(avg(slice.map((r) => r.metrics.calorieAbsError))),
      calorieMape: round1(avg(slice.map((r) => r.metrics.caloriePctError))),
    });
  }
  return quartiles;
}

function pctOf(results, fn) {
  if (!results.length) return 0;
  return Math.round((results.filter(fn).length / results.length) * 1000) / 10;
}

function numberArg(name, fallback) {
  const arg = process.argv.find((value) => value.startsWith(`${name}=`));
  if (!arg) return fallback;
  const value = Number(arg.slice(name.length + 1));
  return Number.isFinite(value) ? value : fallback;
}

function argValue(name, fallback) {
  const arg = process.argv.find((value) => value.startsWith(`${name}=`));
  return arg ? arg.slice(name.length + 1) : fallback;
}

function shuffle(items, seedValue) {
  const rng = mulberry32(seedValue);
  const output = [...items];
  for (let i = output.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [output[i], output[j]] = [output[j], output[i]];
  }
  return output;
}

function mulberry32(value) {
  let seedValue = value;
  return function next() {
    seedValue |= 0;
    seedValue = (seedValue + 0x6d2b79f5) | 0;
    let t = Math.imul(seedValue ^ (seedValue >>> 15), 1 | seedValue);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function avg(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
