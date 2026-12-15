import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { listSupportedLanguages } from "../dist/index.js";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "dist", "wasms");

const pkgJsonPath = require.resolve("tree-sitter-wasms/package.json");
const pkgRoot = path.dirname(pkgJsonPath);
const srcDir = path.join(pkgRoot, "out");

fs.mkdirSync(outDir, { recursive: true });
const wasmNames = [...new Set(listSupportedLanguages().map((lang) => lang.wasmName))];
for (const name of wasmNames) {
  const filename = `tree-sitter-${name}.wasm`;
  fs.copyFileSync(path.join(srcDir, filename), path.join(outDir, filename));
}
fs.copyFileSync(
  path.join(pkgRoot, "LICENSE"),
  path.join(outDir, "LICENSE.tree-sitter-wasms"),
);
console.log(`Copied ${wasmNames.length} tree-sitter WASM grammars and LICENSE to dist/wasms`);
