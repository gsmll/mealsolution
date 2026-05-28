const childProcess = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");
const files = [
  ...walk(path.join(root, "server")).filter((file) => file.endsWith(".js")),
  ...walk(path.join(root, "web-mvp")).filter((file) => file.endsWith(".js")),
  ...walk(path.join(root, "mobile-expo")).filter((file) => file.endsWith(".js")),
];

let failed = false;
for (const file of files) {
  const result = childProcess.spawnSync(process.execPath, ["--check", file], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    failed = true;
    console.error(result.stderr || result.stdout);
  }
}

if (failed) process.exit(1);
console.log(`Checked ${files.length} JavaScript files.`);

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".expo", ".tools"].includes(entry.name)) return [];
      return walk(fullPath);
    }
    return [fullPath];
  });
}
