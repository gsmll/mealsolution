const { analyzeWithNvidia } = require("./nvidia");
const { analyzeWithOpenAI } = require("./openai");
const { chooseNvidiaModel } = require("./modelSelection");

async function analyzeWithConfiguredProvider(payload, config) {
  if (config.visionProvider === "nvidia") {
    const model = chooseNvidiaModel(payload, config);
    return {
      raw: await analyzeWithNvidia({ ...payload, model }, config),
      model,
      source: "nvidia-vlm",
    };
  }

  if (config.visionProvider === "openai") {
    const model = payload.model || config.openAiModel;
    return {
      raw: await analyzeWithOpenAI(payload, config),
      model,
      source: "openai-vlm",
    };
  }

  const error = new Error(`Unsupported VISION_PROVIDER "${config.visionProvider}". Use "nvidia" or "openai".`);
  error.statusCode = 400;
  throw error;
}

module.exports = {
  analyzeWithConfiguredProvider,
};
