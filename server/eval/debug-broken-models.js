const path = require("path");
const { buildPrompt } = require("../extraction/prompt");
const { extractOutputText, parseJsonObject } = require("../lib/text");
const { normalizeAnalysis } = require("../extraction/normalize");
const { loadEnvFile } = require("../lib/env");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

const API_KEY = process.env.NVIDIA_API_KEY;
const BASE_URL = process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1/chat/completions";
const IMG = "https://huggingface.co/datasets/sunli1201/food-nutrients/resolve/main/test/dish_1560798854.png";

const GROUND_TRUTH = { calories: 456, mass: 372, fat: 19.4, carbs: 50.7, protein: 23.5 };

async function fetchImageDataUrl(url) {
  const response = await fetch(url);
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get("content-type") || "image/jpeg";
  return `data:${type};base64,${bytes.toString("base64")}`;
}

async function testModel(modelId, opts = {}) {
  const { maxTokens = 4000, jsonMode = false } = opts;
  console.log(`\n${"=".repeat(70)}`);
  console.log(`MODEL: ${modelId} | maxTokens=${maxTokens} | jsonMode=${jsonMode}`);
  console.log(`${"=".repeat(70)}`);

  const imageDataUrl = await fetchImageDataUrl(IMG);
  const body = {
    model: modelId,
    messages: [{
      role: "user",
      content: [
        { type: "text", text: buildPrompt({ imageDataUrl, mealHint: "", portion: "regular", hiddenAdds: [], percentEaten: 100, localSignals: {} }) },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ],
    }],
    temperature: 0.1,
    top_p: 0.7,
    max_tokens: maxTokens,
    stream: false,
  };
  if (jsonMode) body.response_format = { type: "json_object" };

  const start = Date.now();
  const response = await fetch(BASE_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const respBody = await response.json();
  console.log(`HTTP ${response.status} | ${Date.now() - start}ms`);

  const msg = respBody.choices?.[0]?.message || {};
  const content = msg.content;
  const reasoning = msg.reasoning;

  console.log("\n--- RAW RESPONSE ---");
  console.log("Has content:", typeof content === "string" ? `string(${content.length} chars)` : Array.isArray(content) ? `array(${content.length} parts)` : String(content));
  console.log("Has reasoning:", typeof reasoning === "string" ? `string(${reasoning.length} chars)` : String(reasoning));
  if (respBody.error) console.log("Error:", respBody.error.message);

  if (typeof reasoning === "string" && reasoning) {
    console.log("\n--- REASONING (last 1500 chars) ---");
    console.log(reasoning.slice(-1500));
  }
  if (typeof content === "string" && content) {
    console.log("\n--- CONTENT (full) ---");
    console.log(content);
  }

  // Try parsing
  try {
    const text = extractOutputText(respBody);
    console.log("\n--- EXTRACTED TEXT (last 2000 chars) ---");
    console.log(text.slice(-2000));
    const raw = parseJsonObject(text);
    const analysis = normalizeAnalysis(raw, modelId, "nvidia-vlm");
    const calErr = Math.abs((analysis.calories || 0) - GROUND_TRUTH.calories);
    const comps = (analysis.components || []).filter((c) => (c.portionGrams || 0) > 0);
    console.log(`\nPARSED: ${analysis.calories} kcal (err ${calErr}) | ${comps.length} components with grams | label="${analysis.label}"`);
  } catch (e) {
    console.log(`\nPARSE FAILED: ${e.message}`);
  }
}

async function main() {
  console.log("=== Testing Broken Models ===\n");

  // Nemotron Omni 30B - reasoning model, needs more tokens
  await testModel("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", { maxTokens: 4000 });

  // Llama 90B Vision - returns markdown, try jsonMode
  await testModel("meta/llama-3.2-90b-vision-instruct", { maxTokens: 2000, jsonMode: true });

  // Llama 11B Vision - same issue
  await testModel("meta/llama-3.2-11b-vision-instruct", { maxTokens: 2000, jsonMode: true });
}

main().catch((err) => { console.error("\nFATAL:", err); process.exitCode = 1; });
