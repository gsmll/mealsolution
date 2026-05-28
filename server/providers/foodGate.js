const { extractOutputText, parseJsonObject, toNumber } = require("../lib/text");
const { chooseNvidiaModel } = require("./modelSelection");

function buildFoodGatePrompt() {
  return `
You are the semantic food gate for a passive meal scanning app.

Classify whether the image contains food or drink worth sending to nutrition analysis.

Return only valid JSON:
{
  "label": "food" or "not_food",
  "confidence": 0.0,
  "analysisMode": "visible_food" | "packaged_product" | "nutrition_label" | "menu_item" | "drink" | "not_food",
  "foodType": "short phrase or empty string",
  "shouldAnalyze": true,
  "reasons": ["short visual reason"],
  "qualityFlags": ["blurred", "too_far", "partial", "ambiguous", "no_food"]
}

Rules:
- Mark food for edible food, drinks, packaged food, visible Nutrition Facts panels, restaurant plates, snacks, frozen meals, and meal prep containers.
- Mark not_food for people, rooms, pets, furniture, screens, hands with no food, clothing, landscapes, documents, tools, and blank surfaces.
- If uncertain but food-like, label food with confidence below 0.7.
- If there is no recognizable food or drink, shouldAnalyze must be false.
- Do not estimate calories. This is only a gate.
`;
}

async function classifyFoodWithConfiguredProvider(payload, config) {
  if (config.visionProvider === "nvidia") {
    const model = chooseNvidiaModel(payload, config);
    return normalizeGateResult(await classifyWithNvidia({ ...payload, model }, config), model, "nvidia-food-gate");
  }
  if (config.visionProvider === "openai") {
    const model = payload.model || config.openAiModel;
    return normalizeGateResult(await classifyWithOpenAI(payload, config), model, "openai-food-gate");
  }

  const error = new Error(`Unsupported VISION_PROVIDER "${config.visionProvider}". Use "nvidia" or "openai".`);
  error.statusCode = 400;
  throw error;
}

async function classifyWithNvidia(payload, config) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    const error = new Error("NVIDIA_API_KEY is not configured.");
    error.statusCode = 503;
    error.missingKey = "NVIDIA_API_KEY";
    throw error;
  }
  validateImagePayload(payload);

  const response = await fetch(config.nvidiaBaseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: payload.model || config.nvidiaModel,
      messages: [
        {
          role: "system",
          content:
            "Return only one valid JSON object that matches the requested schema. Do not include markdown, prose, chain-of-thought, or explanations.",
        },
        {
          role: "user",
          content: [
            { type: "text", text: buildFoodGatePrompt() },
            { type: "image_url", image_url: { url: payload.imageDataUrl } },
          ],
        },
      ],
      temperature: 0,
      top_p: 0.2,
      max_tokens: 500,
      response_format: { type: "json_object" },
      stream: false,
    }),
  });

  const responseBody = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      responseBody.error?.message ||
      responseBody.detail ||
      responseBody.message ||
      `NVIDIA request failed (${response.status}).`;
    const error = new Error(message);
    error.statusCode = response.status;
    throw error;
  }

  return parseJsonObject(extractOutputText(responseBody));
}

async function classifyWithOpenAI(payload, config) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const error = new Error("OPENAI_API_KEY is not configured.");
    error.statusCode = 503;
    error.missingKey = "OPENAI_API_KEY";
    throw error;
  }
  validateImagePayload(payload);

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: payload.model || config.openAiModel,
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: buildFoodGatePrompt() },
            { type: "input_image", image_url: payload.imageDataUrl, detail: config.imageDetail },
          ],
        },
      ],
      temperature: 0,
      max_output_tokens: 500,
    }),
  });

  const responseBody = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(responseBody.error?.message || `OpenAI request failed (${response.status}).`);
    error.statusCode = response.status;
    throw error;
  }

  return parseJsonObject(extractOutputText(responseBody));
}

function normalizeGateResult(raw, model, source) {
  const label = String(raw.label || raw.classification || "").toLowerCase().includes("not")
    ? "not_food"
    : "food";
  const confidence = Math.max(0, Math.min(1, toNumber(raw.confidence, 0.5)));
  const shouldAnalyze = raw.shouldAnalyze == null ? label === "food" : Boolean(raw.shouldAnalyze);
  const qualityFlags = Array.isArray(raw.qualityFlags) ? raw.qualityFlags.slice(0, 6).map(String) : [];
  return {
    source,
    model,
    label,
    confidence,
    analysisMode: label === "not_food"
      ? "not_food"
      : String(raw.analysisMode || "visible_food"),
    foodType: String(raw.foodType || raw.food_type || ""),
    shouldAnalyze: label === "food" && shouldAnalyze,
    reasons: Array.isArray(raw.reasons) ? raw.reasons.slice(0, 4).map(String) : [],
    qualityFlags: label === "not_food" ? [...new Set([...qualityFlags, "no_food"])] : qualityFlags,
  };
}

function validateImagePayload(payload) {
  if (!payload.imageDataUrl || !String(payload.imageDataUrl).startsWith("data:image/")) {
    const error = new Error("imageDataUrl is required and must be a data:image URL.");
    error.statusCode = 400;
    throw error;
  }
}

module.exports = {
  classifyFoodWithConfiguredProvider,
};
