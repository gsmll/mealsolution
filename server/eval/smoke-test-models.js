const fs = require("fs");
const path = require("path");
const { buildPrompt } = require("../extraction/prompt");
const { extractOutputText, parseJsonObject } = require("../lib/text");
const { normalizeAnalysis } = require("../extraction/normalize");
const { loadEnvFile } = require("../lib/env");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

const API_KEY = process.env.NVIDIA_API_KEY;
const BASE_URL = process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1/chat/completions";

// Model list from build.nvidia.com — ordered by spatial reasoning strength
const MODELS = [
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", label: "nemotron-omni-30b", priority: 1, maxTokens: 4000, jsonMode: false, temperature: 0 },
  { id: "google/gemma-4-31b-it", label: "gemma-4-31b", priority: 2, maxTokens: 1500, jsonMode: false, temperature: 0.1 },
  { id: "meta/llama-3.2-90b-vision-instruct", label: "llama-90b-vision", priority: 3, maxTokens: 2000, jsonMode: true, temperature: 0.1 },
  { id: "moonshotai/kimi-k2.6", label: "kimi-k2.6", priority: 4, maxTokens: 1500, jsonMode: false, temperature: 0.1 },
  { id: "nvidia/llama-3.1-nemotron-nano-vl-8b-v1", label: "nemotron-nano-8b (current)", priority: 99, maxTokens: 1500, jsonMode: false, temperature: 0.1 },
];

// Test image: use Nutrition5k dish_1560798854 at offset=1000 (456 kcal, 16 ingredients)
const TEST_IMAGE_URL = "https://huggingface.co/datasets/sunli1201/food-nutrients/resolve/main/test/dish_1560798854.png";

const GROUND_TRUTH = {
  calories: 456,
  mass: 372,
  fat: 19.4,
  carbs: 50.7,
  protein: 23.5,
};

const PAYLOAD = {
  mealHint: "",
  portion: "regular",
  hiddenAdds: [],
  percentEaten: 100,
  forceAnalyze: true,
  localSignals: {},
};

async function callNvidiaModel(model, imageDataUrl) {
  const body = {
    model: model.id,
    messages: [{
      role: "user",
      content: [
        { type: "text", text: buildPrompt({ imageDataUrl, ...PAYLOAD }) },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ],
    }],
    temperature: model.temperature ?? 0.1,
    top_p: 0.7,
    max_tokens: model.maxTokens || 1500,
    stream: false,
  };

  if (model.jsonMode) {
    body.response_format = { type: "json_object" };
  }

  const response = await fetch(BASE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error?.message || body.detail || `HTTP ${response.status}`);
  }

  const responseBody = await response.json();
  const raw = parseJsonObject(extractOutputText(responseBody));
  return normalizeAnalysis(raw, model.id, "nvidia-vlm");
}

async function fetchImageDataUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Image fetch failed (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get("content-type") || "image/jpeg";
  return `data:${type};base64,${bytes.toString("base64")}`;
}

function evaluate(analysis, groundTruth) {
  const calAbs = Math.abs((analysis.calories || 0) - groundTruth.calories);
  const calPct = groundTruth.calories ? Math.round((calAbs / groundTruth.calories) * 1000) / 10 : 0;
  const grams = analysis.portionGrams || 0;
  const gramAbs = groundTruth.mass ? Math.abs(grams - groundTruth.mass) : 0;
  const components = analysis.components || [];
  const compsWithGrams = components.filter((c) => (c.portionGrams || 0) > 0);
  const compCoverage = components.length ? compsWithGrams.length / components.length : 0;

  return {
    calories: analysis.calories || 0,
    calAbsError: Math.round(calAbs),
    calPctError: calPct,
    grams,
    gramAbsError: Math.round(gramAbs),
    label: analysis.label || "",
    componentCount: components.length,
    componentsWithGrams: compsWithGrams.length,
    compCoverage: Math.round(compCoverage * 100),
    analysisMode: analysis.analysisMode || "",
    confidence: analysis.confidence || 0,
    componentNames: compsWithGrams.map((c) => `${c.name}(${c.portionGrams}g)`).slice(0, 8),
  };
}

async function main() {
  console.log("=== NVIDIA NIM Model Smoke Test ===\n");
  console.log(`Image: ${TEST_IMAGE_URL}`);
  console.log(`Ground truth: ${GROUND_TRUTH.calories} kcal, ${GROUND_TRUTH.mass}g`);
  console.log(`Models to test: ${MODELS.length}\n`);

  const imageDataUrl = await fetchImageDataUrl(TEST_IMAGE_URL);
  const results = [];
  const errors = [];

  for (const model of MODELS) {
    process.stdout.write(`[${model.label}] `);
    try {
      const start = Date.now();
      const analysis = await callNvidiaModel(model, imageDataUrl);
      const elapsed = Date.now() - start;
      const metrics = evaluate(analysis, GROUND_TRUTH);

      results.push({ model: model.label, modelId: model.id, metrics, elapsedMs: elapsed });
      console.log(`${metrics.calories} kcal (err ${metrics.calAbsError}/${metrics.calPctError}%) ${metrics.componentCount} components, ${metrics.componentsWithGrams} with grams, ${elapsed}ms`);
      if (metrics.componentNames.length) {
        console.log(`  components: ${metrics.componentNames.join(", ")}`);
      }
    } catch (err) {
      console.log(`FAIL: ${err.message.slice(0, 120)}`);
      errors.push({ model: model.label, modelId: model.id, error: err.message });
    }
  }

  console.log(`\n${"=".repeat(70)}`);
  console.log("RANKING (by calorie error)");
  console.log(`${"=".repeat(70)}`);
  console.log(
    `${"Model".padEnd(24)} ${"Cal".padEnd(7)} ${"Err".padEnd(7)} ${"Err%".padEnd(7)} ${"Comp".padEnd(6)} ${"gCov".padEnd(6)} ${"Lat".padEnd(6)}`
  );
  console.log("-".repeat(70));

  const ranked = results.sort((a, b) => a.metrics.calAbsError - b.metrics.calAbsError);
  for (const r of ranked) {
    const m = r.metrics;
    console.log(
      `${r.model.padEnd(24)} ${String(m.calories).padEnd(7)} ${String(m.calAbsError).padEnd(7)} ${String(m.calPctError + "%").padEnd(7)} ${String(m.componentCount).padEnd(6)} ${String(m.compCoverage + "%").padEnd(6)} ${String(r.elapsedMs + "ms").padEnd(6)}`
    );
  }

  if (ranked.length) {
    const best = ranked[0];
    console.log(`\nBEST: ${best.model} — ${best.metrics.calAbsError} kcal error (${best.metrics.calPctError}%), ${best.metrics.componentCount} components, ${best.metrics.componentsWithGrams} with grams`);
  }

  for (const e of errors) {
    console.log(`\nFAILED: ${e.model} — ${e.error}`);
  }

  const outPath = path.resolve(__dirname, "model-smoke-test-results.json");
  fs.writeFileSync(outPath, JSON.stringify({
    image: TEST_IMAGE_URL,
    groundTruth: GROUND_TRUTH,
    models: MODELS.map((m) => m.id),
    results,
    errors,
    timestamp: new Date().toISOString(),
  }, null, 2));
  console.log(`\nWrote ${outPath}`);
}

main().catch((err) => {
  console.error("\nFATAL:", err);
  process.exitCode = 1;
});
