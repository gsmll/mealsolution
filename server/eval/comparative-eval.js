const path = require("path");
const fs = require("fs");
const { buildPrompt } = require("../extraction/prompt");
const { extractOutputText, parseJsonObject } = require("../lib/text");
const { normalizeAnalysis } = require("../extraction/normalize");
const { loadEnvFile } = require("../lib/env");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

const API_KEY = process.env.NVIDIA_API_KEY;
const BASE_URL = process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1/chat/completions";
const DATASET = "sunli1201/food-nutrients";
const repoBaseUrl = `https://huggingface.co/datasets/${DATASET}/resolve/main`;

const MODELS = [
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", label: "nemotron-omni-30b", maxTokens: 4000, temperature: 0 },
  { id: "google/gemma-4-31b-it", label: "gemma-4-31b", maxTokens: 1500, temperature: 0.1 },
];

const SAMPLE = 5;
const OFFSET = 1000;

async function callModel(model, imageDataUrl) {
  const response = await fetch(BASE_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      model: model.id,
      messages: [{ role: "user", content: [
        { type: "text", text: buildPrompt({ imageDataUrl, mealHint: "", portion: "regular", hiddenAdds: [], percentEaten: 100, localSignals: {} }) },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ]}],
      temperature: model.temperature, top_p: 0.7, max_tokens: model.maxTokens, stream: false,
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || `HTTP ${response.status}`);
  return normalizeAnalysis(parseJsonObject(extractOutputText(body)), model.id, "nvidia-vlm");
}

async function fetchRows(offset, length) {
  const resp = await fetch(`${repoBaseUrl}/metadata.jsonl`);
  const lines = (await resp.text()).trim().split(/\r?\n/);
  return lines.slice(offset, offset + length).map((l) => ({ row: JSON.parse(l) }));
}

function normalizeRow(entry) {
  const r = entry.row || {};
  const cal = Number(r.total_calories || r.calories || 0);
  if (!cal) return null;
  return { id: String(r.id || entry.row_idx || ""), imageUrl: `${repoBaseUrl}/${String(r.file_name || "").replace(/\\/g, "/")}`, expected: { calories: cal, mass: Number(r.total_mass || 0) } };
}

async function fetchImageDataUrl(url) {
  const resp = await fetch(url);
  const bytes = Buffer.from(await resp.arrayBuffer());
  return `data:${resp.headers.get("content-type") || "image/jpeg"};base64,${bytes.toString("base64")}`;
}

async function main() {
  console.log(`=== Comparative Eval: nemotron-omni vs gemma-4-31b ===\n`);
  console.log(`Dataset: ${DATASET} | offset=${OFFSET} | sample=${SAMPLE}\n`);

  const rows = (await fetchRows(OFFSET, SAMPLE)).map(normalizeRow).filter(Boolean);
  console.log(`Loaded ${rows.length} rows\n`);

  for (const model of MODELS) {
    console.log(`\n--- Testing ${model.label} ---`);
    const results = [];

    for (const row of rows) {
      const start = Date.now();
      try {
        const imageDataUrl = await fetchImageDataUrl(row.imageUrl);
        const analysis = await callModel(model, imageDataUrl);
        const elapsed = Date.now() - start;
        const calErr = Math.abs((analysis.calories || 0) - row.expected.calories);
        const pct = row.expected.calories ? Math.round((calErr / row.expected.calories) * 1000) / 10 : 0;
        const comps = (analysis.components || []).filter((c) => (c.portionGrams || 0) > 0);

        results.push({ id: row.id, expected: row.expected.calories, got: analysis.calories, calorieError: calErr, pctError: pct, components: comps.length, withGrams: comps.length, label: analysis.label, elapsedMs: elapsed });
        console.log(`  ${row.id}: exp=${Math.round(row.expected.calories)} got=${analysis.calories} kcal err=${calErr}/${pct}% ${comps.length}comp ${elapsed}ms`);
      } catch (e) {
        results.push({ id: row.id, errorMessage: e.message.slice(0, 100) });
        console.log(`  ${row.id}: FAIL ${e.message.slice(0, 100)}`);
      }
    }

    const valid = results.filter((r) => !r.errorMessage);
    const errors = valid.map((r) => r.calorieError);
    const pcts = valid.map((r) => r.pctError);
    const mae = valid.length ? Math.round(errors.reduce((s, r) => s + r, 0) / valid.length * 10) / 10 : 0;
    const mape = valid.length ? Math.round(pcts.reduce((s, r) => s + r, 0) / valid.length * 10) / 10 : 0;

    console.log(`\n${model.label} SUMMARY: ${valid.length}/${results.length} valid | MAE=${mae} kcal | MAPE=${mape}%`);

    const outPath = path.resolve(__dirname, `comparative-eval-${model.label}.json`);
    fs.writeFileSync(outPath, JSON.stringify({ model: model.label, dataset: DATASET, offset: OFFSET, sample: SAMPLE, summary: { count: valid.length, mae, mape, totalResults: results.length }, results }, null, 2));
    console.log(`Wrote ${outPath}\n`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
