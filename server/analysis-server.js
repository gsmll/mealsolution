const fs = require("fs");
const http = require("http");
const path = require("path");
const { buildConfig, loadEnvFile, providerKeyName } = require("./lib/env");
const { createStores } = require("./lib/jsonStore");
const { readJson, send, sendJson } = require("./lib/http");
const { createAnalysisPipeline } = require("./pipeline/analyze");
const { classifyFoodWithConfiguredProvider } = require("./providers/foodGate");
const { RESOLVER_PRIORITY } = require("./resolvers/sourceRanking");
const { saveCorrection } = require("./resolvers/userMemory");

loadEnvFile(path.resolve(__dirname, "..", ".env"));

const root = path.resolve(__dirname, "..", "web-mvp");
const dataDir = path.resolve(__dirname, "data");
const config = buildConfig();
const stores = createStores(dataDir);
const pipeline = createAnalysisPipeline(config, stores);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

async function handleAnalyze(req, res) {
  try {
    const payload = await readJson(req);
    const analysis = await pipeline.analyze(payload);
    sendJson(res, 200, analysis);
  } catch (error) {
    sendError(res, error);
  }
}

async function handleFoodGate(req, res) {
  try {
    const payload = await readJson(req);
    const result = await classifyFoodWithConfiguredProvider(payload, config);
    sendJson(res, 200, result);
  } catch (error) {
    sendError(res, error);
  }
}

async function handleCreateCorrection(req, res) {
  try {
    const payload = await readJson(req);
    const correction = saveCorrection(payload, stores);
    sendJson(res, 201, { correction });
  } catch (error) {
    sendError(res, error);
  }
}

function handleListCorrections(res) {
  const corrections = stores.corrections.read().corrections || [];
  sendJson(res, 200, { corrections: corrections.slice(0, 50) });
}

function handleConfig(res) {
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY);
  const hasNvidiaKey = Boolean(process.env.NVIDIA_API_KEY);
  sendJson(res, 200, {
    provider: config.visionProvider,
    hasOpenAiKey,
    hasNvidiaKey,
    hasProviderKey: config.visionProvider === "nvidia" ? hasNvidiaKey : hasOpenAiKey,
    model: config.visionProvider === "nvidia" ? config.nvidiaModel : config.openAiModel,
    openAiModel: config.openAiModel,
    nvidiaModel: config.nvidiaModel,
    allowedModels: config.visionProvider === "nvidia" ? config.nvidiaAllowedModels : [config.openAiModel],
    nvidiaBaseUrl: config.nvidiaBaseUrl,
    imageDetail: config.imageDetail,
    pipeline: {
      foodGate: "client_on_device_first",
      debugFoodGateEndpoint: "vlm_opt_in",
      productLookup: "openfoodfacts",
      visibleLabelResolver: true,
      usdaFdcResolver: Boolean(config.fdcApiKey),
      restaurantMenuResolver: true,
      userCorrections: true,
      cache: true,
      portionModel: {
        visualPrior: true,
        scaleReferenceVolume: true,
        depthSegmentationVolume: true,
        onboardModels: config.portionVisionEnabled,
        provider: config.portionVisionProvider,
      },
      resolverPriority: RESOLVER_PRIORITY,
      interactionModel: "passive_first",
    },
  });
}

function sendError(res, error) {
  const status = error.statusCode || 500;
  sendJson(res, status, {
    error: error.message,
    needsApiKey: status === 503,
    missingKey: error.missingKey || (status === 503 ? providerKeyName(config.visionProvider) : undefined),
  });
}

function serveStatic(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const cleanPath = decodeURIComponent(requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname);
  const filePath = path.normalize(path.join(root, cleanPath));

  if (!filePath.startsWith(root)) {
    send(res, 403, "Forbidden", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, req.method === "HEAD" ? "" : data, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url?.startsWith("/api/config")) {
    handleConfig(res);
    return;
  }

  if (req.method === "GET" && req.url?.startsWith("/api/corrections")) {
    handleListCorrections(res);
    return;
  }

  if (req.method === "POST" && req.url?.startsWith("/api/corrections")) {
    handleCreateCorrection(req, res);
    return;
  }

  if (req.method === "POST" && req.url?.startsWith("/api/food-gate")) {
    handleFoodGate(req, res);
    return;
  }

  if (req.method === "POST" && req.url?.startsWith("/api/analyze")) {
    handleAnalyze(req, res);
    return;
  }

  if (req.method === "GET" || req.method === "HEAD") {
    serveStatic(req, res);
    return;
  }

  send(res, 405, "Method not allowed", { "Content-Type": "text/plain; charset=utf-8" });
});

server.listen(config.port, "0.0.0.0", () => {
  console.log(`MealScan MVP running at http://localhost:${config.port}`);
});
