import { classifyFoodFrameWithBackendDebug } from "./apiClient";

export const gateProviders = Object.freeze({
  tflite: "tflite",
  backendDebug: "backend_debug",
});

export async function classifyFoodFrame({
  provider = gateProviders.tflite,
  apiBaseUrl,
  imageDataUrl,
}) {
  if (provider === gateProviders.backendDebug) {
    const result = await classifyFoodFrameWithBackendDebug({ apiBaseUrl, imageDataUrl });
    return {
      ...result,
      tokenSpend: true,
      qualityFlags: mergeFlags(result.qualityFlags, ["debug_vlm_gate"]),
    };
  }

  return classifyWithTfliteModel({ imageDataUrl });
}

async function classifyWithTfliteModel({ imageDataUrl }) {
  try {
    if (!imageDataUrl || !String(imageDataUrl).startsWith("data:image/")) {
      throw new Error("No captured frame was available for the classifier.");
    }

    await assertTfliteRuntimeAvailable();
    await preprocessForTflite();
  } catch (error) {
    return tfliteUnavailableResult(error);
  }
}

async function assertTfliteRuntimeAvailable() {
  await import("react-native-fast-tflite");
}

async function preprocessForTflite() {
  throw new Error(
    "TFLite preprocessing is not wired for Expo Camera JPEG captures yet. Use a native frame processor that provides decoded RGB pixels before enabling this classifier.",
  );
}

function tfliteUnavailableResult(error) {
  return {
    source: "on-device-food-gate",
    model: "tflite-not-ready",
    label: "unknown",
    confidence: 0,
    analysisMode: "unknown",
    foodType: "",
    shouldAnalyze: false,
    tokenSpend: false,
    requiresModel: true,
    qualityFlags: ["tflite_classifier_not_ready"],
    reasons: [
      "On-device TFLite gate is reserved for a development build with native RGB frame preprocessing.",
      "Use Debug backend gate in Expo Go while testing scans.",
      String(error?.message || error),
    ],
  };
}

function mergeFlags(existing, flags) {
  return Array.from(new Set([...(Array.isArray(existing) ? existing : []), ...flags]));
}
