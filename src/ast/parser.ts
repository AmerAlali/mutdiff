import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Parser from "web-tree-sitter";
import type { LanguageSpec } from "../languages/registry.js";

const require = createRequire(import.meta.url);

let initialized = false;
const parserCache = new Map<string, Parser>();
let wasmsDirCache: string | null = null;

export function resolveWasmsDir(): string {
  if (wasmsDirCache) return wasmsDirCache;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "wasms"),
    path.resolve(here, "../../dist/wasms"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "tree-sitter-typescript.wasm"))) {
      wasmsDirCache = candidate;
      return wasmsDirCache;
    }
  }
  const pkgJsonPath = require.resolve("tree-sitter-wasms/package.json");
  wasmsDirCache = path.join(path.dirname(pkgJsonPath), "out");
  return wasmsDirCache;
}

export async function ensureParserInit(): Promise<void> {
  if (initialized) return;
  await Parser.init();
  initialized = true;
}

/**
 * Reuse one cached WASM Parser per language to prevent WASM heap leaks across repeated parses.
 */
export async function getParserForLanguage(spec: LanguageSpec): Promise<Parser> {
  await ensureParserInit();
  const cached = parserCache.get(spec.wasmName);
  if (cached) return cached;

  const wasmPath = path.join(resolveWasmsDir(), `tree-sitter-${spec.wasmName}.wasm`);
  const lang = await Parser.Language.load(wasmPath);
  const parser = new Parser();
  parser.setLanguage(lang);
  parserCache.set(spec.wasmName, parser);
  return parser;
}

export async function parseSource(
  source: string,
  spec: LanguageSpec,
): Promise<Parser.Tree> {
  const parser = await getParserForLanguage(spec);
  return parser.parse(source);
}
