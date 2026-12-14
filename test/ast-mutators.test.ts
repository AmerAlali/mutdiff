import { describe, expect, it } from "vitest";
import { extractMutantsFromSource } from "../src/ast/mutators.js";
import { parseSource } from "../src/ast/parser.js";
import { getLanguageForFile } from "../src/languages/registry.js";
import { applySchemataToSource, partitionIntoSchemataWaves } from "../src/languages/schemata.js";

function allLines(src: string): Set<number> {
  return new Set(src.split("\n").map((_, i) => i + 1));
}

describe("Tree-sitter AST mutant extraction & schemata syntax validity across all 12 languages", () => {
  const cases: Array<{ file: string; source: string; expectMin: number }> = [
    {
      file: "auth.ts",
      source: `export function canAccess(isAdmin: boolean, score: number): boolean {\n  if (!isAdmin) return false;\n  return score >= 10;\n}\n`,
      expectMin: 2,
    },
    {
      file: "Button.tsx",
      source: `export function guard(disabled: boolean, count: number) {\n  if (disabled) return null;\n  return count > 0;\n}\n`,
      expectMin: 2,
    },
    {
      file: "calc.js",
      source: `export function valid(a, b) {\n  if (a === b) return true;\n  return a >= 0;\n}\n`,
      expectMin: 2,
    },
    {
      file: "billing.py",
      source: `def charge(amount, active):\n    if not active:\n        return False\n    return amount >= 100\n`,
      expectMin: 2,
    },
    {
      file: "verifier.go",
      source: `package auth\n\nfunc Allow(admin bool, age int) bool {\n\tif !admin {\n\t\treturn false\n\t}\n\treturn age >= 18\n}\n`,
      expectMin: 2,
    },
    {
      file: "lib.rs",
      source: `pub fn allow(admin: bool, age: i32) -> bool {\n    if !admin {\n        return false;\n    }\n    age >= 18\n}\n`,
      expectMin: 2,
    },
    {
      file: "Auth.java",
      source: `class Auth {\n  boolean allow(boolean admin, int age) {\n    if (!admin) { return false; }\n    return age >= 18;\n  }\n}\n`,
      expectMin: 2,
    },
    {
      file: "Auth.php",
      source: `<?php\nfunction allow($admin, $age) {\n  if (!$admin) { return false; }\n  return $age >= 18;\n}\n`,
      expectMin: 2,
    },
    {
      file: "auth.rb",
      source: `def allow(admin, age)\n  if !admin\n    return false\n  end\n  return age >= 18\nend\n`,
      expectMin: 2,
    },
    {
      file: "Auth.cs",
      source: `class Auth {\n  bool Allow(bool admin, int age) {\n    if (!admin) { return false; }\n    return age >= 18;\n  }\n}\n`,
      expectMin: 2,
    },
    {
      file: "Auth.kt",
      source: `fun allow(admin: Boolean, age: Int): Boolean {\n  if (!admin) { return false }\n  return age >= 18\n}\n`,
      expectMin: 2,
    },
    {
      file: "auth.cpp",
      source: `bool allow(bool admin, int age) {\n  if (!admin) { return false; }\n  return age >= 18;\n}\n`,
      expectMin: 2,
    },
    {
      file: "Auth.swift",
      source: `func allow(admin: Bool, age: Int) -> Bool {\n  if !admin { return false }\n  return age >= 18\n}\n`,
      expectMin: 2,
    },
  ];

  for (const tc of cases) {
    it(`extracts high-signal AST mutants & emits syntax-valid schemata for ${tc.file}`, async () => {
      const spec = getLanguageForFile(tc.file)!;
      expect(spec).not.toBeNull();
      const mutants = await extractMutantsFromSource({
        file: tc.file,
        absPath: `/tmp/${tc.file}`,
        source: tc.source,
        changedLines: allLines(tc.source),
        spec,
      });
      expect(mutants.length).toBeGreaterThanOrEqual(tc.expectMin);
      expect(mutants[0]!.severity).toBe("CRITICAL");
      expect(mutants[0]!.kind).toBe("guard-bypass");

      // Re-parse EVERY schemata wave with Tree-sitter to guarantee ZERO syntax errors!
      if (spec.supportsBooleanSchemata) {
        mutants.forEach((m, i) => (m.id = String(i + 1)));
        const waves = partitionIntoSchemataWaves(mutants.map((mutant) => ({ mutant })));
        for (const wave of waves) {
          const waveMutants = wave.map((w) => w.mutant);
          const patched = applySchemataToSource(tc.source, waveMutants);
          const reparsed = await parseSource(patched, spec);
          expect(reparsed.rootNode.hasError).toBe(false);
          reparsed.delete();
        }
      }
    });
  }

  it("strictly scopes mutations to changed lines, skips logging, and honors mutdiff-ignore", async () => {
    const source = [
      `export function check(a: number, b: number) {`,
      `  console.log(a >= b);`, // line 2: logging -> skip
      `  if (a === 0) return false; // mutdiff-ignore`, // line 3: suppressed -> skip
      `  if (b < 0) return false;`, // line 4: NOT in changedLines -> skip
      `  return a >= b;`, // line 5: in changedLines -> MUTATE!
      `}`,
    ].join("\n");

    const spec = getLanguageForFile("check.ts")!;
    const mutants = await extractMutantsFromSource({
      file: "check.ts",
      absPath: "/tmp/check.ts",
      source,
      changedLines: new Set([2, 3, 5]),
      spec,
    });

    expect(mutants).toHaveLength(1);
    expect(mutants[0]!.line).toBe(5);
    expect(mutants[0]!.kind).toBe("boundary");
    expect(mutants[0]!.mutatedCode).toBe("a > b");
  });

  it("demotes SSR / NODE_ENV boilerplate guards to MEDIUM so real auth guards rank first", async () => {
    const source = [
      `export function handler(isAdmin: boolean) {`,
      `  if (typeof window === "undefined") return;`,
      `  if (!isAdmin) return false;`,
      `  return true;`,
      `}`,
    ].join("\n");

    const spec = getLanguageForFile("handler.ts")!;
    const mutants = await extractMutantsFromSource({
      file: "handler.ts",
      absPath: "/tmp/handler.ts",
      source,
      changedLines: allLines(source),
      spec,
    });

    expect(mutants[0]!.line).toBe(3);
    expect(mutants[0]!.severity).toBe("CRITICAL");
    const ssrMutant = mutants.find((m) => m.line === 2);
    expect(ssrMutant?.severity).toBe("MEDIUM");
  });

  it("injects aliased Go __mutdiff_os import safely even when os is already imported", async () => {
    const source = `package auth\n\nimport "os"\n\nfunc Check(x int) bool {\n\t_ = os.Getenv("X")\n\treturn x >= 5\n}\n`;
    const spec = getLanguageForFile("check.go")!;
    const mutants = await extractMutantsFromSource({
      file: "check.go",
      absPath: "/tmp/check.go",
      source,
      changedLines: allLines(source),
      spec,
    });
    mutants.forEach((m, i) => (m.id = String(i + 1)));
    const patched = applySchemataToSource(source, mutants);
    expect(patched).toContain('import __mutdiff_os "os"');
    expect(patched).toContain('__mutdiff_os.Getenv("__MUTDIFF_ID") == "1"');
    const reparsed = await parseSource(patched, spec);
    expect(reparsed.rootNode.hasError).toBe(false);
    reparsed.delete();
  });
});
