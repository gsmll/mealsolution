const { buildPrompt } = require("../extraction/prompt");
const { extractOutputText, parseJsonObject } = require("../lib/text");
const { chooseNvidiaModel } = require("./modelSelection");

async function analyzeWithNvidia(payload, config) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    const error = new Error("NVIDIA_API_KEY is not configured.");
    error.statusCode = 503;
    error.missingKey = "NVIDIA_API_KEY";
    throw error;
  }

  validateImagePayload(payload);

  const model = chooseNvidiaModel(payload, config);
  const first = await requestNvidiaAnalysis(apiKey, { ...payload, model }, config, buildPrompt(payload), 0.2);
  const firstText = extractOutputText(first);
  try {
    return parseJsonObject(firstText);
  } catch {
    const retry = await requestNvidiaAnalysis(
      apiKey,
      { ...payload, model },
      config,
      buildJsonRetryPrompt(payload, firstText),
      0.1,
    );
    const retryText = extractOutputText(retry);
    try {
      return parseJsonObject(retryText);
    } catch (parseError) {
      const error = new Error(`Model returned non-JSON output (${retryText.slice(0, 200)}...)`);
      error.statusCode = 500;
      error.debugOutput = retryText.slice(0, 1000);
      throw error;
    }
  }
}

async function requestNvidiaAnalysis(apiKey, payload, config, prompt, topP) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.providerTimeoutMs || 45000);
  let response;
  try {
    response = await fetch(config.nvidiaBaseUrl, {
      method: "POST",
      signal: controller.signal,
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
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: payload.imageDataUrl },
              },
            ],
          },
        ],
        temperature: 0,
        top_p: topP,
        max_tokens: config.nvidiaAnalyzeMaxTokens || config.nvidiaMaxTokens || 6000,
        response_format: { type: "json_object" },
        stream: false,
      }),
    });
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("NVIDIA analysis request timed out.");
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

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

  return responseBody;
}

function buildJsonRetryPrompt(payload, previousOutput) {
  return `${buildPrompt(payload)}

The previous response was invalid and started with:
${String(previousOutput || "").slice(0, 500)}

Return exactly one valid JSON object using the requested schema. Start with "{" and end with "}". Do not include prose, markdown, reasoning, apologies, or partial sentences.`;
}

function validateImagePayload(payload) {
  if (!payload.imageDataUrl || !String(payload.imageDataUrl).startsWith("data:image/")) {
    const error = new Error("imageDataUrl is required and must be a data:image URL.");
    error.statusCode = 400;
    throw error;
  }
}

module.exports = {
  analyzeWithNvidia,
};
