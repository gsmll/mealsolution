const crypto = require("crypto");

const STOP_TOKENS = new Set([
  "and",
  "for",
  "frozen",
  "meal",
  "net",
  "the",
  "with",
]);

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function canonicalText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/trader\s+joe'?s/g, "trader joes")
    .replace(/nutrition\s+facts/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value) {
  return canonicalText(value)
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_TOKENS.has(token));
}

function toRange(value, fallbackCalories) {
  if (Array.isArray(value) && value.length >= 2) {
    return [
      Math.round(toNumber(value[0], fallbackCalories * 0.75)),
      Math.round(toNumber(value[1], fallbackCalories * 1.25)),
    ];
  }

  return [Math.round(fallbackCalories * 0.75), Math.round(fallbackCalories * 1.25)];
}

function normalizePortionGrams(value, calories) {
  let grams = Math.round(toNumber(value, 0));
  if (grams > 0 && grams <= 16 && calories >= 180) {
    grams = Math.round(grams * 28.3495);
  }
  if (grams > 0 && calories / grams > 12 && calories >= 180) {
    grams = 0;
  }
  return grams;
}

function parseJsonObject(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error("The model did not return a JSON object.");
  }

  let jsonStr = cleaned.slice(start, end + 1);
  // Fix model malformation: duplicate opening braces like `productClues: { {`
  jsonStr = jsonStr.replace(/:\s*\{\s*\{/g, ": {");
  // Find first balanced JSON object (handles trailing text)
  let depth = 0;
  let firstClose = -1;
  for (let i = 0; i < jsonStr.length; i++) {
    if (jsonStr[i] === "{" && (i === 0 || jsonStr[i - 1] !== "\\")) depth++;
    else if (jsonStr[i] === "}" && (i === 0 || jsonStr[i - 1] !== "\\")) {
      depth--;
      if (depth === 0) { firstClose = i + 1; break; }
    }
  }
  if (firstClose > 0 && firstClose < jsonStr.length) {
    jsonStr = jsonStr.slice(0, firstClose);
  }
  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    throw new Error("The model did not return a valid JSON object.");
  }
}

function extractOutputText(responseBody) {
  if (responseBody.output_text) return responseBody.output_text;

  const chatMessage = responseBody.choices?.[0]?.message;
  if (chatMessage) {
    const content = chatMessage.content;
    if (typeof content === "string" && content.trim()) return content;
    if (Array.isArray(content)) {
      const text = content
        .map((part) => {
          if (typeof part === "string") return part;
          return part.text || part.content || "";
        })
        .join("\n")
        .trim();
      if (text) return text;
    }
    const reasoning = chatMessage.reasoning;
    if (typeof reasoning === "string" && reasoning.trim()) return reasoning;
  }

  const chunks = [];
  for (const output of responseBody.output || []) {
    for (const content of output.content || []) {
      if (content.type === "output_text" && content.text) chunks.push(content.text);
      if (content.type === "text" && content.text) chunks.push(content.text);
    }
  }
  return chunks.join("\n").trim();
}

function dataUrlPayload(dataUrl) {
  const text = String(dataUrl || "");
  const comma = text.indexOf(",");
  return comma === -1 ? "" : text.slice(comma + 1);
}

function hashDataUrl(dataUrl) {
  return crypto.createHash("sha256").update(dataUrlPayload(dataUrl)).digest("hex");
}

function stableHash(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

module.exports = {
  canonicalText,
  clamp,
  extractOutputText,
  hashDataUrl,
  normalizePortionGrams,
  parseJsonObject,
  stableHash,
  toNumber,
  toRange,
  tokenize,
};
