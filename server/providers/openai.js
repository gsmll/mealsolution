const { buildPrompt } = require("../extraction/prompt");
const { extractOutputText, parseJsonObject } = require("../lib/text");

async function analyzeWithOpenAI(payload, config) {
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
            { type: "input_text", text: buildPrompt(payload) },
            {
              type: "input_image",
              image_url: payload.imageDataUrl,
              detail: config.imageDetail,
            },
          ],
        },
      ],
      temperature: 0.1,
      max_output_tokens: 1500,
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

function validateImagePayload(payload) {
  if (!payload.imageDataUrl || !String(payload.imageDataUrl).startsWith("data:image/")) {
    const error = new Error("imageDataUrl is required and must be a data:image URL.");
    error.statusCode = 400;
    throw error;
  }
}

module.exports = {
  analyzeWithOpenAI,
};
