import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractMutantsFromSource } from "../src/ast/mutators.js";
import { parseSource } from "../src/ast/parser.js";
import { parseArgs } from "../src/cli.js";
import { collectDiffSelection, parseUnifiedDiff } from "../src/diff/git-diff.js";
import { runCommandAsync } from "../src/engine/exec.js";
import { runMutdiff } from "../src/engine/runner.js";
import { getLanguageForFile } from "../src/languages/registry.js";
import { applySchemataToSource, partitionIntoSchemataWaves } from "../src/languages/schemata.js";

const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@mutdiff.dev"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "mutdiff-test"], { cwd: dir });
  return dir;
}

function allLines(src: string): Set<number> {
  return new Set(src.split("\n").map((_, i) => i + 1));
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Security, AST Edge Cases & CI Correctness Regressions", () => {
  it("handles embedded comments inside if (...) cleanly in TS and Kotlin without syntax errors", async () => {
    const tsSrc = `export function f(a: boolean) {\n  if (/* guard */ !a) return false;\n  return true;\n}\n`;
    const tsSpec = getLanguageForFile("f.ts")!;
    const tsMutants = await extractMutantsFromSource({
      file: "f.ts",
      absPath: "/tmp/f.ts",
      source: tsSrc,
      changedLines: allLines(tsSrc),
      spec: tsSpec,
    });
    expect(tsMutants[0]!.originalCode).toBe("!a");
    tsMutants.forEach((m, i) => (m.id = String(i + 1)));
    for (const wave of partitionIntoSchemataWaves(tsMutants.map((mutant) => ({ mutant })))) {
      const tsTree = await parseSource(applySchemataToSource(tsSrc, wave.map((w) => w.mutant)), tsSpec);
      expect(tsTree.rootNode.hasError).toBe(false);
      tsTree.delete();
    }

    const ktSrc = `fun f(a: Boolean): Boolean {\n  if (/* c */ !a) { return false }\n  return true\n}\n`;
    const ktSpec = getLanguageForFile("f.kt")!;
    const ktMutants = await extractMutantsFromSource({
      file: "f.kt",
      absPath: "/tmp/f.kt",
      source: ktSrc,
      changedLines: allLines(ktSrc),
      spec: ktSpec,
    });
    expect(ktMutants[0]!.originalCode).not.toContain("/*");
    ktMutants.forEach((m, i) => (m.id = String(i + 1)));
    for (const wave of partitionIntoSchemataWaves(ktMutants.map((mutant) => ({ mutant })))) {
      const ktTree = await parseSource(applySchemataToSource(ktSrc, wave.map((w) => w.mutant)), ktSpec);
      expect(ktTree.rootNode.hasError).toBe(false);
      ktTree.delete();
    }
  });

  it("skips Swift guard let, C++17 if-init, Rust let_chain, and Rust #[cfg(test)] modules", async () => {
    const swiftSrc = `func f(_ a: Int?) -> Bool {\n  guard let x = a else { return false }\n  return x >= 1\n}\n`;
    const swiftSpec = getLanguageForFile("f.swift")!;
    const swiftMutants = await extractMutantsFromSource({
      file: "f.swift",
      absPath: "/tmp/f.swift",
      source: swiftSrc,
      changedLines: allLines(swiftSrc),
      spec: swiftSpec,
    });
    expect(swiftMutants.some((m) => m.line === 2 && (m.kind === "guard-bypass" || m.kind === "cond-false"))).toBe(false);
    expect(swiftMutants.some((m) => m.line === 3 && m.kind === "boundary")).toBe(true);

    const cppSrc = `bool f(int* p) {\n  if (int x = *p; x > 0) return true;\n  return false;\n}\n`;
    const cppSpec = getLanguageForFile("f.cpp")!;
    const cppMutants = await extractMutantsFromSource({
      file: "f.cpp",
      absPath: "/tmp/f.cpp",
      source: cppSrc,
      changedLines: allLines(cppSrc),
      spec: cppSpec,
    });
    expect(cppMutants.some((m) => m.kind === "guard-bypass")).toBe(false);

    const rsSrc = [
      `pub fn ok(a: Option<i32>) -> bool {`,
      `    if let Some(x) = a && x > 0 { return true; }`,
      `    false`,
      `}`,
      `#[cfg(test)]`,
      `mod tests {`,
      `    #[test]`,
      `    fn t() { if 1 != 2 { panic!(); } }`,
      `}`,
    ].join("\n");
    const rsSpec = getLanguageForFile("lib.rs")!;
    const rsMutants = await extractMutantsFromSource({
      file: "lib.rs",
      absPath: "/tmp/lib.rs",
      source: rsSrc,
      changedLines: allLines(rsSrc),
      spec: rsSpec,
    });
    // Must NOT mutate inside #[cfg(test)] mod tests or `if let ... &&`!
    expect(rsMutants.some((m) => m.line >= 6)).toBe(false);
    expect(rsMutants.some((m) => m.kind === "guard-bypass")).toBe(false);
  });

  it("injects Go __mutdiff_os import AFTER real package clause even with package keyword in leading block comment", async () => {
    const goSrc = [
      `/*`,
      `package docs example`,
      `*/`,
      `package realpkg`,
      ``,
      `func Valid(x int) bool {`,
      `\treturn x >= 1`,
      `}`,
    ].join("\n");
    const goSpec = getLanguageForFile("real.go")!;
    const mutants = await extractMutantsFromSource({
      file: "real.go",
      absPath: "/tmp/real.go",
      source: goSrc,
      changedLines: allLines(goSrc),
      spec: goSpec,
    });
    mutants.forEach((m, i) => (m.id = String(i + 1)));
    const patched = applySchemataToSource(goSrc, mutants);
    expect(patched).toContain('package realpkg\nimport __mutdiff_os "os"\n');
    const tree = await parseSource(patched, goSpec);
    expect(tree.rootNode.hasError).toBe(false);
    tree.delete();
  });

  it("ignores spoofed `+++ b/...` lines inside added diff hunks", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,0 +1,2 @@",
      "+++ b/evil.ts",
      "+const x = 1;",
    ].join("\n");
    const parsed = parseUnifiedDiff(diff);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.file).toBe("src/a.ts");
  });

  it("throws clear error on invalid/unfetched --base ref and rejects git flag injection", () => {
    const repo = makeTempRepo("mutdiff-ref-");
    fs.writeFileSync(path.join(repo, "a.js"), "export const x = 1;\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    expect(() =>
      collectDiffSelection({ repoRoot: repo, base: "origin/does-not-exist" }),
    ).toThrow(/fetch-depth: 0/);
    expect(() =>
      collectDiffSelection({ repoRoot: repo, base: "--output=/tmp/pwn" }),
    ).toThrow(/Invalid git ref/);
  });

  it("validates CLI numeric flags strictly (rejects NaN / 80% / invalid init target) and supports --flag=value", () => {
    expect(() => parseArgs(["--min-score", "80%"])).toThrow(/Invalid percentage/);
    expect(() => parseArgs(["--max", "abc"])).toThrow(/Invalid integer/);
    expect(() => parseArgs(["--concurrency", "0"])).toThrow(/Invalid integer/);
    expect(() => parseArgs(["init", "bogus"])).toThrow(/Unknown init target/);
    expect(parseArgs(["init", "--help"]).subcommand).toBe("help");

    const ok = parseArgs(["--max=10", "--min-score=85", "--concurrency=2"]);
    expect(ok.options.maxMutants).toBe(10);
    expect(ok.options.minScore).toBe(85);
    expect(ok.options.concurrency).toBe(2);
  });

  it("invalidates cache in --files mode when a test file is weakened and keeps git status clean via .mutdiff/.gitignore", async () => {
    const repo = makeTempRepo("mutdiff-cache-inv-");
    fs.writeFileSync(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "c", type: "module", scripts: { test: "node --test" } }),
    );
    fs.writeFileSync(
      path.join(repo, "rule.js"),
      `export function ok(n) {\n  return n >= 5;\n}\n`,
    );
    fs.writeFileSync(
      path.join(repo, "rule.test.js"),
      `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { ok } from "./rule.js";\ntest("strong", () => { assert.equal(ok(5), true); assert.equal(ok(4), false); });\n`,
    );
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const r1 = await runMutdiff({
      cwd: repo,
      files: ["rule.js"],
      maxMutants: 5,
      concurrency: 2,
      format: "json",
    });
    expect(r1.summary.score).toBe(100);
    // .mutdiff/.gitignore keeps git status 100% clean!
    const gitStatus = execFileSync("git", ["status", "--short"], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
    expect(gitStatus).toBe("");

    // Now WEAKEN the test file -> cache MUST invalidate and catch the survivor!
    fs.writeFileSync(
      path.join(repo, "rule.test.js"),
      `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { ok } from "./rule.js";\ntest("weak", () => { assert.equal(ok(10), true); });\n`,
    );
    const r2 = await runMutdiff({
      cwd: repo,
      files: ["rule.js"],
      maxMutants: 5,
      concurrency: 2,
      format: "json",
    });
    expect(r2.summary.cachedHits).toBe(0);
    expect(r2.summary.survived).toBe(1);
    expect(r2.summary.score).toBe(0);
  });

  it("kills grandchild infinite-loop processes cleanly on timeout without hanging", async () => {
    const start = Date.now();
    const res = await runCommandAsync(
      {
        cmd: `node -e "setInterval(() => {}, 1000)"`,
        args: [],
        cwd: process.cwd(),
        shell: true,
      },
      {},
      300,
    );
    expect(res.timedOut).toBe(true);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
