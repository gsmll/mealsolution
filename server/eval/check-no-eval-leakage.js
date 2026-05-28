const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");
const productionRoots = ["server", "mobile-expo/src", "web-mvp"].map((item) => path.join(root, item));
const bannedPatterns = [
  /dish_\d+/i,
  /food-gate-real-images/i,
  /mobile-food-gate-results/i,
  /food-gate-dataset-results/i,
  /image-dataset-results/i,
  /sunli1201\/food-nutrients/i,
  /avnishs17\/food_not_food/i,
  /\d+_(?:not_)?food\.jpg/i,
  /455\.506744/,
  /156079\d+/,
];

const ignoredDirs = new Set(["node_modules", ".expo", ".tools", "data", "eval"]);
let failures = 0;

for (const rootDir of productionRoots) {
  for (const file of walk(rootDir)) {
    const text = fs.readFileSync(file, "utf8");
    for (const pattern of bannedPatterns) {
      if (pattern.test(text)) {
        failures += 1;
        console.error(`LEAK ${path.relative(root, file)} matched ${pattern}`);
      }
    }
  }
}

if (failures) process.exit(1);
console.log("No eval fixture identifiers found in production source.");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory() && ignoredDirs.has(entry.name)) return [];
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(fullPath);
    if (!/\.(js|json|html|css|md)$/.test(entry.name)) return [];
    return [fullPath];
  });
}
