import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getParserForLanguage, resolveWasmsDir } from "../src/ast/parser.js";
import { listSupportedLanguages } from "../src/languages/registry.js";

describe("bundled tree-sitter WASM grammars (#8)", () => {
  it("ships only the required WASM grammars in dist/wasms when built", () => {
    const wasmsDir = resolveWasmsDir();
    const expectedFiles = new Set(
      listSupportedLanguages().map((lang) => `tree-sitter-${lang.wasmName}.wasm`),
    );

    expect(expectedFiles.size).toBe(13);

    if (wasmsDir.endsWith(path.join("dist", "wasms"))) {
      const actualFiles = fs
        .readdirSync(wasmsDir)
        .filter((f) => f.endsWith(".wasm"));
      expect(new Set(actualFiles)).toEqual(expectedFiles);
      expect(
        fs.existsSync(path.join(wasmsDir, "LICENSE.tree-sitter-wasms")),
      ).toBe(true);
    } else {
      for (const file of expectedFiles) {
        expect(fs.existsSync(path.join(wasmsDir, file))).toBe(true);
      }
    }
  });

  it("loads every supported language parser from the resolved WASM directory", async () => {
    for (const lang of listSupportedLanguages()) {
      const parser = await getParserForLanguage(lang);
      expect(parser).toBeDefined();
    }
  });
});
