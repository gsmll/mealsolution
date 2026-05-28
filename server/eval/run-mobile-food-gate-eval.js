const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");

const mobileRequire = createRequire(path.resolve(__dirname, "..", "..", "mobile-expo", "package.json"));
const legacyDeps = loadLegacyDeps();
const tf = legacyDeps?.tf;
const mobilenet = legacyDeps?.mobilenet;
const jpeg = legacyDeps?.jpeg;

const IMAGE_DIR = path.resolve(__dirname, "food-gate-real-images");
const OUT_PATH = path.resolve(__dirname, "mobile-food-gate-results.json");
const DATASET = "avnishs17/food_not_food";
const CONFIG = "default";
const SPLIT = "train";
const ROWS_URL = "https://datasets-server.huggingface.co/rows";

const useDataset = process.argv.includes("--dataset");
const samplePerClass = numberArg("--sample-per-class", 10);
const seed = numberArg("--seed", Math.floor(Date.now() % 1000000));
const rng = mulberry32(seed);

const FOOD_TERMS = [
  "apple",
  "acorn squash",
  "artichoke",
  "banana",
  "bagel",
  "bell pepper",
  "broccoli",
  "burrito",
  "butternut squash",
  "carbonara",
  "cheeseburger",
  "chocolate",
  "consomme",
  "custard apple",
  "cucumber",
  "dough",
  "eggnog",
  "espresso",
  "fig",
  "food",
  "french loaf",
  "granny smith",
  "head cabbage",
  "hotdog",
  "ice cream",
  "ice lolly",
  "lemon",
  "mashed potato",
  "meat loaf",
  "menu",
  "orange",
  "pineapple",
  "pizza",
  "pomegranate",
  "potpie",
  "pretzel",
  "restaurant",
  "sauce",
  "spaghetti squash",
  "spaghetti",
  "strawberry",
  "syrup",
  "taco",
  "trifle",
  "zucchini",
];

const FOOD_CONTEXT_TERMS = ["bowl", "cup", "dish", "plate", "platter", "soup bowl", "tray", "wok"];
const NON_FOOD_TERMS = [
  "book",
  "car",
  "cat",
  "chair",
  "computer",
  "desk",
  "dog",
  "keyboard",
  "laptop",
  "monitor",
  "person",
  "screen",
  "sofa",
  "street",
  "table lamp",
  "tree",
];

async function main() {
  if (!legacyDeps) {
    console.log(
      "SKIP legacy MobileNet gate eval: mobile app now targets TFLite, and @tensorflow deps are not installed.",
    );
    console.log(
      "Use eval:semantic-gate for dataset-level food/no-food checks, or add a native TFLite runner before benchmarking the app classifier.",
    );
    return;
  }

  const cases = useDataset ? await fetchDatasetCases() : readSavedImageCases();

  await tf.ready();
  const model = await mobilenet.load({ version: 2, alpha: 0.5 });
  const results = [];

  for (const item of cases) {
    const imageTensor = jpegBufferToTensor(item.bytes);
    const predictions = await model.classify(imageTensor, 5);
    imageTensor.dispose();
    const scored = scorePredictions(predictions);
    const predictedFood = scored.label === "food";
    const result = {
      id: item.id,
      expectedFood: item.expectedFood,
      predictedFood,
      pass: predictedFood === item.expectedFood,
      ...scored,
    };
    results.push(result);
    console.log(
      `${result.pass ? "PASS" : "FAIL"} ${item.id} expected=${item.expectedFood ? "food" : "not_food"} ` +
        `pred=${scored.label} conf=${Math.round(scored.confidence * 100)}% top="${scored.foodType}"`,
    );
  }

  const summary = summarize(results);
  fs.writeFileSync(OUT_PATH, JSON.stringify({ dataset: useDataset ? DATASET : "saved-images", seed, summary, results }, null, 2));
  console.log(
    `SUMMARY n=${summary.count} accuracy=${summary.accuracy}% ` +
      `food_recall=${summary.foodRecall}% not_food_specificity=${summary.notFoodSpecificity}%`,
  );

  if (summary.foodRecall < 85 || summary.notFoodSpecificity < 85) {
    process.exitCode = 1;
  }
}

function loadLegacyDeps() {
  try {
    return {
      tf: mobileRequire("@tensorflow/tfjs"),
      mobilenet: mobileRequire("@tensorflow-models/mobilenet"),
      jpeg: mobileRequire("jpeg-js"),
    };
  } catch {
    return null;
  }
}

function readSavedImageCases() {
  if (!fs.existsSync(IMAGE_DIR)) {
    throw new Error(`Missing image fixture directory: ${IMAGE_DIR}`);
  }

  return fs
    .readdirSync(IMAGE_DIR)
    .filter((file) => file.endsWith(".jpg"))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => ({
      id: file,
      expectedFood: file.includes("_food.jpg") && !file.includes("_not_food.jpg"),
      bytes: fs.readFileSync(path.join(IMAGE_DIR, file)),
    }));
}

async function fetchDatasetCases() {
  const foodOffsets = sampleOffsets(0, 3999, samplePerClass);
  const notFoodOffsets = sampleOffsets(4000, 7999, samplePerClass);
  const rows = [
    ...(await Promise.all(foodOffsets.map((offset) => fetchRow(offset, true)))),
    ...(await Promise.all(notFoodOffsets.map((offset) => fetchRow(offset, false)))),
  ];

  return Promise.all(
    rows.map(async (row) => ({
      id: `row=${row.rowIdx}`,
      expectedFood: row.expectedFood,
      bytes: await fetchBytes(row.imageUrl),
    })),
  );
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
    expectedFood,
    imageUrl: row.row.image.src,
  };
}

async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Image fetch failed (${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

function jpegBufferToTensor(bytes) {
  const raw = jpeg.decode(bytes, { useTArray: true });
  const rgb = new Uint8Array(raw.width * raw.height * 3);
  for (let src = 0, dst = 0; src < raw.data.length; src += 4, dst += 3) {
    rgb[dst] = raw.data[src];
    rgb[dst + 1] = raw.data[src + 1];
    rgb[dst + 2] = raw.data[src + 2];
  }
  return tf.tensor3d(rgb, [raw.height, raw.width, 3], "int32");
}

function scorePredictions(predictions) {
  const ranked = Array.isArray(predictions) ? predictions : [];
  const foodScore = maxMatchingProbability(ranked, FOOD_TERMS);
  const contextScore = maxMatchingProbability(ranked, FOOD_CONTEXT_TERMS);
  const nonFoodScore = maxMatchingProbability(ranked, NON_FOOD_TERMS);
  const topFoodBoost = predictionMatchesTerms(ranked[0], FOOD_TERMS) ? 0.45 : 0;
  const secondaryFoodScore = maxMatchingProbability(ranked.slice(1), secondaryFoodTerms());
  const secondaryFoodBoost = secondaryFoodScore >= 0.035 ? 0.39 : 0;
  const score = clamp(
    Math.max(foodScore, topFoodBoost, secondaryFoodBoost, foodScore * 0.82 + contextScore * 0.36),
  );
  const label =
    score >= 0.36 && score >= nonFoodScore * 0.95
      ? "food"
      : nonFoodScore >= 0.42 && score < 0.28
        ? "not_food"
        : "unknown";

  return {
    label,
    confidence: label === "food" ? score : label === "not_food" ? nonFoodScore : Math.max(score, nonFoodScore),
    foodType: String(ranked[0]?.className || ""),
    predictions: ranked.slice(0, 5).map((item) => ({
      label: item.className,
      probability: Number(item.probability || 0),
    })),
  };
}

function maxMatchingProbability(predictions, terms) {
  return predictions.reduce((max, prediction) => {
    const className = String(prediction.className || "").toLowerCase();
    const probability = Number(prediction.probability || 0);
    return terms.some((term) => className.includes(term)) ? Math.max(max, probability) : max;
  }, 0);
}

function predictionMatchesTerms(prediction, terms) {
  const className = String(prediction?.className || "").toLowerCase();
  return terms.some((term) => className.includes(term));
}

function secondaryFoodTerms() {
  return FOOD_TERMS.filter((term) => !["espresso", "menu", "restaurant"].includes(term));
}

function summarize(results) {
  const food = results.filter((item) => item.expectedFood);
  const notFood = results.filter((item) => !item.expectedFood);
  return {
    count: results.length,
    accuracy: pct(results.filter((item) => item.pass).length, results.length),
    foodRecall: pct(food.filter((item) => item.predictedFood).length, food.length),
    notFoodSpecificity: pct(notFood.filter((item) => !item.predictedFood).length, notFood.length),
    falsePositives: notFood.filter((item) => item.predictedFood).map((item) => item.id),
    falseNegatives: food.filter((item) => !item.predictedFood).map((item) => item.id),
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

function numberArg(name, fallback) {
  const arg = process.argv.find((value) => value.startsWith(`${name}=`));
  if (!arg) return fallback;
  const value = Number(arg.slice(name.length + 1));
  return Number.isFinite(value) ? value : fallback;
}

function pct(value, total) {
  if (!total) return 0;
  return Math.round((value / total) * 1000) / 10;
}

function clamp(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
