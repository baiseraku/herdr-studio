const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function exportsOf(source) {
  const names = new Set();
  for (const m of source.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const exported = cleaned.split(/\s+as\s+/).pop().trim();
      if (exported) names.add(exported);
    }
  }
  return names;
}

const dirs = ["mods/studio", "mods/studio-home", "mods/studio-popup"];
const fileExports = new Map();
const files = [];

for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".js")) continue;
    const full = path.resolve(dir, entry);
    files.push(full);
    fileExports.set(full, exportsOf(fs.readFileSync(full, "utf8")));
  }
}

let checked = 0;
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g)) {
    const relDir = path.relative(process.cwd(), path.dirname(file));
    // install.py combines studio-popup/main.js with studio/popup.js and Herdr's native menu/main.js.
    if (relDir === "mods/studio-popup" && m[2] === "./native.js") continue;
    const target = (relDir === "mods/studio-popup" && m[2] === "./popup.js")
      ? path.resolve("mods/studio/popup.js")
      : path.resolve(path.dirname(file), m[2]);
    const exported = fileExports.get(target);
    assert.ok(exported, `${path.relative(process.cwd(), file)} imports missing module ${m[2]}`);
    for (const part of m[1].split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const imported = cleaned.split(/\s+as\s+/)[0].trim();
      assert.ok(
        exported.has(imported),
        `${path.relative(process.cwd(), file)} imports missing export "${imported}" from ${m[2]}`
      );
      checked++;
    }
  }
}

console.log(`ESM import/export check passed (${checked} symbols across ${files.length} files)`);
