const DEFAULT_API_BASE_URL = "http://10.0.0.58:4174";

export function normalizeApiBaseUrl(value) {
  return String(value || DEFAULT_API_BASE_URL).replace(/\/+$/, "");
}

export function imageDataUrlFromPhoto(photo) {
  if (!photo?.base64) return "";
  return `data:image/jpeg;base64,${photo.base64}`;
}

export async function classifyFoodFrameWithBackendDebug({ apiBaseUrl, imageDataUrl }) {
  return postJson(`${normalizeApiBaseUrl(apiBaseUrl)}/api/food-gate`, { imageDataUrl });
}

export async function analyzeMealFrame({
  apiBaseUrl,
  imageDataUrl,
  mealHint,
  portion,
  hiddenAdds,
  percentEaten,
  gateResult,
  model,
}) {
  return postJson(`${normalizeApiBaseUrl(apiBaseUrl)}/api/analyze`, {
    imageDataUrl,
    model,
    mealHint,
    portion,
    hiddenAdds,
    percentEaten,
    forceAnalyze: true,
    localSignals: {
      foodClassifier: gateResult
        ? {
            label: gateResult.label,
            confidence: gateResult.confidence,
            model: gateResult.model,
          }
        : null,
    },
  });
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}
