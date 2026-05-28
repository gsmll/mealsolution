const path = require("path");
const { buildPrompt } = require("../extraction/prompt");
const { loadEnvFile } = require("../lib/env");

loadEnvFile(path.resolve(__dirname, "..", "..", ".env"));

const API_KEY = process.env.NVIDIA_API_KEY;
const BASE_URL = process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1/chat/completions";

const FAILED_MODELS = [
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "nvidia/cosmos-reason2-8b",
  "meta/llama-3.2-90b-vision-instruct",
  "meta/llama-3.2-11b-vision-instruct",
];

const IMG = "https://huggingface.co/datasets/sunli1201/food-nutrients/resolve/main/test/dish_1560798854.png";

async function fetchImageDataUrl(url) {
  const response = await fetch(url);
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get("content-type") || "image/jpeg";
  return `data:${type};base64,${bytes.toString("base64")}`;
}

async function main() {
  const imageDataUrl = await fetchImageDataUrl(IMG);

  for (const modelId of FAILED_MODELS) {
    console.log(`\n${"=".repeat(60)}`);
    console.log(`MODEL: ${modelId}`);
    console.log(`${"=".repeat(60)}`);

    try {
      const response = await fetch(BASE_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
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
          max_tokens: 1500,
          stream: false,
        }),
      });

      const body = await response.json();
      console.log(`Status: ${response.status}`);
      const content = body.choices?.[0]?.message?.content;
      if (typeof content === "string") {
        console.log("Content (first 2000 chars):");
        console.log(content.slice(0, 2000));
      } else if (Array.isArray(content)) {
        console.log("Content (array):");
        for (const part of content.slice(0, 3)) {
          console.log(JSON.stringify(part).slice(0, 500));
        }
      } else {
        console.log("Full response body keys:", Object.keys(body));
        console.log("Choices:", JSON.stringify(body.choices?.slice(0, 1)).slice(0, 500));
        console.log("Error:", body.error?.message || "none");
      }
    } catch (err) {
      console.log(`ERROR: ${err.message}`);
    }
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
