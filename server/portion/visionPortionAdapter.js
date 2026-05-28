const { spawn } = require("child_process");
const path = require("path");
const { computeScale } = require("../estimation/scale");

let unavailableReason = null;

async function inferVisionPortionModel(payload, analysis, config) {
  if (!config.portionVisionEnabled || config.portionVisionProvider === "off") {
    return { portionModel: null, status: "disabled" };
  }
  if (unavailableReason) {
    return { portionModel: null, status: "unavailable", reason: unavailableReason };
  }

  const components = Array.isArray(analysis.components)
    ? analysis.components.filter((component) => component.visible !== false)
    : [];
  if (!components.length) return { portionModel: null, status: "no_components" };

  const runnerComponents = buildRunnerComponents(components, analysis, payload);
  if (!runnerComponents.length) return { portionModel: null, status: "no_localizable_components" };

  const runnerInput = {
    imageDataUrl: payload.imageDataUrl,
    components: runnerComponents,
    scale: resolveRunnerScale(payload),
    camera: payload.camera || null,
    options: {
      provider: config.portionVisionProvider,
    },
  };

  const result = await runPortionRunner(runnerInput, config);
  if (result.status === "unavailable") {
    unavailableReason = result.reason || result.missing?.join(", ") || "local model dependencies missing";
    return { portionModel: null, status: "unavailable", reason: unavailableReason };
  }
  if (result.status !== "ok" || !Array.isArray(result.regions) || !result.regions.length) {
    return { portionModel: null, status: result.status || "no_regions", reason: result.reason || "" };
  }

  return {
    portionModel: {
      source: result.source || "sam2+depth_anything_v2",
      scale: result.scale || runnerInput.scale || null,
      regions: result.regions,
    },
    status: "ok",
  };
}

function buildRunnerComponents(components, analysis, payload) {
  const payloadBox = normalizedBox(payload.foodBox || payload.localSignals?.foodBox);
  const analysisBox = normalizedBox(analysis.foodBoundingBox || analysis.boundingBox);
  const fallbackBox = payloadBox || analysisBox || { x: 0.04, y: 0.04, width: 0.92, height: 0.92 };
  const visible = components
    .map((component) => ({
      name: component.name,
      preparation: component.preparation || "",
      boundingBox: normalizedBox(component.boundingBox),
      portionGrams: component.portionGrams || 0,
    }))
    .filter((component) => component.name);

  if (!visible.length) return [];
  if (visible.some((component) => component.boundingBox)) {
    return visible.map((component) => ({
      ...component,
      boundingBox: component.boundingBox || fallbackBox,
    }));
  }

  const totalGrams = visible.reduce((sum, component) => sum + Number(component.portionGrams || 0), 0);
  return [{
    name: visible.length === 1 ? visible[0].name : "visible meal",
    preparation: "",
    boundingBox: fallbackBox,
    portionGrams: totalGrams,
  }];
}

function normalizedBox(box) {
  if (!box || typeof box !== "object") return null;
  const x = clamp01(Number(box.x ?? box.left));
  const y = clamp01(Number(box.y ?? box.top));
  const width = clamp01(Number(box.width ?? box.w));
  const height = clamp01(Number(box.height ?? box.h));
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return {
    x,
    y,
    width: Math.min(width, 1 - x),
    height: Math.min(height, 1 - y),
  };
}

function clamp01(value) {
  if (!Number.isFinite(value)) return NaN;
  return Math.max(0, Math.min(1, value));
}

function runPortionRunner(input, config) {
  return new Promise((resolve) => {
    const runnerPath = config.portionRunnerPath || path.resolve(__dirname, "sam2_depth_anything_runner.py");
    const child = spawn(config.portionPythonPath || "python", [runnerPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        PORTION_VISION_PROVIDER: config.portionVisionProvider || "local_sam2_depth_anything_v2",
      },
    });

    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      resolve({ status: "timeout", reason: "SAM2/Depth Anything runner timed out." });
    }, config.portionRunnerTimeoutMs || 25000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      resolve({ status: "unavailable", reason: error.message });
    });
    child.on("close", () => {
      clearTimeout(timeout);
      try {
        resolve(JSON.parse(stdout || "{}"));
      } catch {
        resolve({ status: "error", reason: stderr || stdout || "Invalid runner output." });
      }
    });

    child.stdin.end(`${JSON.stringify(input)}\n`);
  });
}

function resolveRunnerScale(payload) {
  const provided = payload.portionModel?.scale || payload.depthEstimation?.scale;
  if (provided) return provided;

  const ref = payload.scaleReference || {};
  return computeScale(ref.type || "credit_card", Number(ref.pixelWidth || 0), Number(ref.pixelHeight || 0));
}

module.exports = {
  inferVisionPortionModel,
};
