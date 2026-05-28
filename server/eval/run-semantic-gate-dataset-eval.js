const DATASET = "avnishs17/food_not_food";
const CONFIG = "default";
const SPLIT = "train";
const ROWS_URL = "https://datasets-server.huggingface.co/rows";

const apiBaseUrl = argValue("--api", "http://localhost:4173");
const samplePerClass = Number(argValue("--sample-per-class", "5"));
const seed = Number(argValue("--seed", "7"));
const rng = mulberry32(seed);

async function main() {
  const foodOffsets = sampleOffsets(0, 3999, samplePerClass);
  const notFoodOffsets = sampleOffsets(4000, 7999, samplePerClass);
  const rows = [
    ...(await Promise.all(foodOffsets.map((offset) => fetchRow(offset, true)))),
    ...(await Promise.all(notFoodOffsets.map((offset) => fetchRow(offset, false)))),
  ];

  const results = [];
  for (const row of rows) {
    const imageDataUrl = await fetchImageDataUrl(row.imageUrl);
    const gate = await classify(imageDataUrl);
    const predictedFood = gate.label === "food" && gate.shouldAnalyze !== false;
    const pass = predictedFood === row.expectedFood;
    results.push({ row, gate, predictedFood, pass });
    console.log(
      `${pass ? "PASS" : "FAIL"} row=${row.rowIdx} expected=${row.expectedFood ? "food" : "not_food"} ` +
        `got=${gate.label} conf=${Math.round(gate.confidence * 100)} mode=${gate.analysisMode}`,
    );
  }

  const summary = summarize(results);
  console.log(
    `SUMMARY n=${summary.count} accuracy=${summary.accuracy}% ` +
      `food_recall=${summary.foodRecall}% not_food_specificity=${summary.notFoodSpecificity}%`,
  );
  if (summary.foodRecall < 90 || summary.notFoodSpecificity < 90) process.exitCode = 1;
}

async function fetchRow(offset, expectedFood) {
  const url = new URL(ROWS_URL);
  url.searchParams.set("dataset", DATASET);
  url.searchParams.set("config", CONFIG);
  url.searchParams.set("split", SPLIT);
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("length", "1");
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Rows request failed (${response.status}).`);
  const body = await response.json();
  const row = body.rows?.[0];
  if (!row?.row?.image?.src) throw new Error(`No image for row ${offset}.`);
  return {
    rowIdx: row.row_idx,
    label: row.row.label,
    expectedFood,
    imageUrl: row.row.image.src,
  };
}

async function fetchImageDataUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Image fetch failed (${response.status}).`);
  const contentType = response.headers.get("content-type") || "image/jpeg";
  const bytes = Buffer.from(await response.arrayBuffer());
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

async function classify(imageDataUrl) {
  const response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/food-gate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageDataUrl }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Food gate failed (${response.status}).`);
  return body;
}

function summarize(results) {
  const total = results.length;
  const correct = results.filter((item) => item.pass).length;
  const food = results.filter((item) => item.row.expectedFood);
  const notFood = results.filter((item) => !item.row.expectedFood);
  return {
    count: total,
    accuracy: pct(correct, total),
    foodRecall: pct(food.filter((item) => item.predictedFood).length, food.length),
    notFoodSpecificity: pct(notFood.filter((item) => !item.predictedFood).length, notFood.length),
  };
}

function sampleOffsets(start, end, count) {
  const selected = new Set();
  while (selected.size < count) {
    selected.add(start + Math.floor(rng() * (end - start + 1)));
  }
  return [...selected];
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

function argValue(name, fallback) {
  const arg = process.argv.find((value) => value.startsWith(`${name}=`));
  return arg ? arg.slice(name.length + 1) : fallback;
}

function pct(num, den) {
  return den ? Math.round((num / den) * 1000) / 10 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
