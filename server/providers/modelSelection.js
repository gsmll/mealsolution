function chooseNvidiaModel(payload, config) {
  const requested = String(payload?.model || "").trim();
  const fallback = config.nvidiaModel;
  const allowed = Array.isArray(config.nvidiaAllowedModels) && config.nvidiaAllowedModels.length
    ? config.nvidiaAllowedModels
    : [fallback];

  if (!requested) return fallback;
  return allowed.includes(requested) ? requested : fallback;
}

module.exports = {
  chooseNvidiaModel,
};
