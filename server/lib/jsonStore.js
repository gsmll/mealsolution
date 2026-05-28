const fs = require("fs");
const path = require("path");

class JsonStore {
  constructor(filePath, fallbackValue) {
    this.filePath = filePath;
    this.fallbackValue = fallbackValue;
  }

  read() {
    try {
      if (!fs.existsSync(this.filePath)) return structuredCloneSafe(this.fallbackValue);
      return JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    } catch {
      return structuredCloneSafe(this.fallbackValue);
    }
  }

  write(value) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    fs.renameSync(tmpPath, this.filePath);
    return value;
  }

  update(mutator) {
    const current = this.read();
    const next = mutator(current);
    return this.write(next);
  }
}

function structuredCloneSafe(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function createStores(dataDir) {
  return {
    analysisCache: new JsonStore(path.join(dataDir, "analysis-cache.json"), { entries: {} }),
    corrections: new JsonStore(path.join(dataDir, "corrections.json"), { corrections: [] }),
    productCache: new JsonStore(path.join(dataDir, "product-cache.json"), { entries: {} }),
    scanHistory: new JsonStore(path.join(dataDir, "scan-history.json"), { scans: [] }),
  };
}

module.exports = {
  JsonStore,
  createStores,
};
