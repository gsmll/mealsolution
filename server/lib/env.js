const fs = require("fs");
const path = require("path");

function loadEnvFile(filePath = path.resolve(__dirname, "..", "..", ".env")) {
  if (!fs.existsSync(filePath)) return;

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;

    const separator = trimmed.indexOf("=");
    if (separator === -1) return;

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (!key || process.env[key]) return;

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  });
}

function resolveVisionProvider() {
  const configured = String(process.env.VISION_PROVIDER || "").trim().toLowerCase();
  if (configured) return configured;
  if (process.env.NVIDIA_API_KEY) return "nvidia";
  if (process.env.OPENAI_API_KEY) return "openai";
  return "nvidia";
}

function buildConfig() {
  const visionProvider = resolveVisionProvider();
  const openAiModel = process.env.OPENAI_MODEL || "gpt-4.1-mini";
  const nvidiaModel =
    process.env.NVIDIA_VISION_MODEL || "nvidia/llama-3.1-nemotron-nano-vl-8b-v1";
  const nvidiaAllowedModels = csv(process.env.NVIDIA_ALLOWED_MODELS || nvidiaModel);
  const nvidiaBaseUrl =
    process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1/chat/completions";
  const fdcApiKey = process.env.FDC_API_KEY || process.env.USDA_FDC_API_KEY || "";
  const bundledPython = path.resolve(
    process.env.USERPROFILE || process.env.HOME || "",
    ".cache",
    "codex-runtimes",
    "codex-primary-runtime",
    "dependencies",
    "python",
    "python.exe",
  );
  const portionVisionProvider =
    process.env.PORTION_VISION_PROVIDER || "local_sam2_depth_anything_v2";

  return {
    port: Number(process.env.PORT || 4174),
    visionProvider,
    openAiModel,
    nvidiaModel,
    nvidiaAllowedModels: nvidiaAllowedModels.includes(nvidiaModel)
      ? nvidiaAllowedModels
      : [nvidiaModel, ...nvidiaAllowedModels],
    nvidiaBaseUrl,
    imageDetail: process.env.IMAGE_DETAIL || "low",
    cacheTtlMs: Number(process.env.CACHE_TTL_MS || 1000 * 60 * 60 * 24 * 14),
    fdcApiKey,
    fdcBaseUrl: process.env.FDC_BASE_URL || "https://api.nal.usda.gov/fdc/v1",
    nvidiaMaxTokens: Number(process.env.NVIDIA_MAX_TOKENS || 4000),
    nvidiaAnalyzeMaxTokens: Number(process.env.NVIDIA_ANALYZE_MAX_TOKENS || 6000),
    portionVisionProvider,
    portionVisionEnabled: portionVisionProvider !== "off",
    portionPythonPath: process.env.PORTION_PYTHON_PATH || (fs.existsSync(bundledPython) ? bundledPython : "python"),
    portionRunnerPath:
      process.env.PORTION_RUNNER_PATH ||
      path.resolve(__dirname, "..", "portion", "sam2_depth_anything_runner.py"),
    portionRunnerTimeoutMs: Number(process.env.PORTION_RUNNER_TIMEOUT_MS || 25000),
  };
}

function csv(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function providerKeyName(provider) {
  if (provider === "nvidia") return "NVIDIA_API_KEY";
  if (provider === "openai") return "OPENAI_API_KEY";
  return "API key";
}

module.exports = {
  buildConfig,
  loadEnvFile,
  providerKeyName,
  resolveVisionProvider,
};
