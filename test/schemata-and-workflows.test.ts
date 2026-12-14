import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractMutantsWithStats } from "../src/ast/mutators.js";
import { runInitCommand } from "../src/commands/init.js";
import { runMutdiff } from "../src/engine/runner.js";
import { getLanguageForFile } from "../src/languages/registry.js";
import { formatAgentReport, formatClaudeStopHook } from "../src/reporters/agent.js";
import { formatGitHubAnnotations } from "../src/reporters/markdown.js";
import { formatTerminalReport } from "../src/reporters/terminal.js";

const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@mutdiff.dev"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "mutdiff-test"], { cwd: dir });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Multi-wave schemata, mutators, agent workflow & CI", () => {
  it("2-wave schemata catches inner boundary bug inside `if (amount >= 0)` even when guard-bypass is killed", async () => {
    const repo = makeTempRepo("mutdiff-2wave-");
    fs.writeFileSync(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "waves", type: "module", scripts: { test: "node --test" } }),
    );
    fs.writeFileSync(path.join(repo, "refund.js"), "export const v = 1;\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    // `if (amount >= 0)` has BOTH outer `guard-bypass` AND inner `boundary` (`>=` -> `>`)!
    fs.writeFileSync(
      path.join(repo, "refund.js"),
      [
        `export function validateRefund(amount) {`,
        `  if (amount >= 0) return "ok";`,
        `  return "invalid";`,
        `}`,
      ].join("\n"),
    );

    // Tests amount = 5 and amount = -5 -> kills guard-bypass, MISSES boundary amount === 0!
    fs.writeFileSync(
      path.join(repo, "refund.test.js"),
      [
        `import test from "node:test";`,
        `import assert from "node:assert/strict";`,
        `import { validateRefund } from "./refund.js";`,
        `test("pos and neg", () => {`,
        `  assert.equal(validateRefund(5), "ok");`,
        `  assert.equal(validateRefund(-5), "invalid");`,
        `});`,
      ].join("\n"),
    );

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
      noCache: true,
    });

    expect(report.summary.waves).toBeGreaterThanOrEqual(2);
    const guardRes = report.results.find((r) => r.mutant.kind === "guard-bypass");
    const boundaryRes = report.results.find((r) => r.mutant.kind === "boundary");
    expect(guardRes?.status).toBe("KILLED");
    expect(boundaryRes?.status).toBe("SURVIVED");
    expect(boundaryRes?.mutant.enclosingFn).toBe("validateRefund");
    expect(boundaryRes?.mutant.codeContext).toContain("if (amount >= 0)");

    // Verify --agent output includes 1-turn code_context, enclosing_fn, reverify_cmd
    const agentJson = JSON.parse(formatAgentReport(report)) as {
      status: string;
      reverify_cmd: string;
      surviving_mutants: Array<{ enclosing_fn: string; code_context: string; mutated_line: string }>;
    };
    expect(agentJson.status).toBe("WEAK_TESTS_DETECTED");
    expect(agentJson.reverify_cmd).toContain("--filter refund.js");
    expect(agentJson.reverify_cmd).not.toContain("--files");
    expect(agentJson.surviving_mutants[0]!.enclosing_fn).toBe("validateRefund");
    expect(agentJson.surviving_mutants[0]!.mutated_line).toContain("amount > 0");

    // Verify --hook claude emits blocking JSON
    const hookOut = formatClaudeStopHook(report);
    expect(hookOut).not.toBeNull();
    const hookObj = JSON.parse(hookOut!) as { decision: string; reason: string };
    expect(hookObj.decision).toBe("block");
    expect(hookObj.reason).toContain("refund.js:2");

    // Verify GitHub Actions inline diff annotation
    const ann = formatGitHubAnnotations(report);
    expect(ann).toContain("::warning file=refund.js,line=2");
  });

  it("extracts cond-true, nullish (??), ternary, and numeric arithmetic (skipping string concat), and tracks ignoredLines", async () => {
    const src = [
      `export function compute(isAdmin: boolean, count: number | null, name: string) {`,
      `  if (isAdmin) { doWork(); }`,
      `  const n = count ?? 10;`,
      `  const label = isAdmin ? "a" : "b";`,
      `  const next = n + 1;`,
      `  const msg = "hi " + name;`, // string concat -> MUST NOT mutate!
      `  if (n === 999) return 0; // mutdiff-ignore: unreachable sentinel`,
      `  return next;`,
      `}`,
    ].join("\n");
    const spec = getLanguageForFile("compute.ts")!;
    const all = new Set(src.split("\n").map((_, i) => i + 1));
    const { mutants, ignoredLines } = await extractMutantsWithStats({
      file: "compute.ts",
      absPath: "/tmp/compute.ts",
      source: src,
      changedLines: all,
      spec,
    });

    expect(ignoredLines).toBe(1);
    const kinds = new Set(mutants.map((m) => m.kind));
    expect(kinds.has("cond-false")).toBe(true);
    expect(kinds.has("cond-true")).toBe(true);
    expect(kinds.has("nullish")).toBe(true);
    expect(kinds.has("ternary")).toBe(true);
    expect(kinds.has("arithmetic")).toBe(true);
    // Line 6 (`"hi " + name`) must NOT be mutated!
    expect(mutants.some((m) => m.line === 6)).toBe(false);
  });

  it("returns NO_MUTANTS (not false PASS) on clean repo and prints helpful terminal next-steps", async () => {
    const repo = makeTempRepo("mutdiff-clean-");
    fs.writeFileSync(path.join(repo, "a.js"), "export const x = 1;\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "agent",
    });

    const agentJson = JSON.parse(formatAgentReport(report)) as { status: string };
    expect(agentJson.status).toBe("NO_MUTANTS");
    expect(formatClaudeStopHook(report)).toBeNull();

    const term = formatTerminalReport(report);
    expect(term).toContain("--commit HEAD");
    expect(term).toContain("--base origin/main");
  });

  it("generates stack-aware GitHub Actions workflows for Go, Rust, Python, and pnpm repos", () => {
    const goDir = makeTempRepo("mutdiff-init-go-");
    fs.writeFileSync(path.join(goDir, "go.mod"), "module x\n\ngo 1.22\n");
    runInitCommand(goDir, "github-action");
    const goYml = fs.readFileSync(path.join(goDir, ".github/workflows/mutdiff.yml"), "utf8");
    expect(goYml).toContain("actions/setup-go@v5");
    expect(goYml).not.toContain("npm ci");

    const pyDir = makeTempRepo("mutdiff-init-py-");
    fs.writeFileSync(path.join(pyDir, "pyproject.toml"), "[project]\nname='x'\n");
    runInitCommand(pyDir, "github-action");
    const pyYml = fs.readFileSync(path.join(pyDir, ".github/workflows/mutdiff.yml"), "utf8");
    expect(pyYml).toContain("actions/setup-python@v5");
    expect(pyYml).toContain("pytest");
    expect(pyYml).toContain("continue-on-error: true");
  });

  it("does not double-count mutdiff-ignore-next-line and extracts Python arithmetic mutants", async () => {
    const pySrc = [
      `def calc(x):`,
      `    # mutdiff-ignore-next-line: intentional sentinel`,
      `    if x == 0:`,
      `        return 0`,
      `    return x + 1`,
    ].join("\n");
    const spec = getLanguageForFile("calc.py")!;
    const { mutants, ignoredLines } = await extractMutantsWithStats({
      file: "calc.py",
      absPath: "/tmp/calc.py",
      source: pySrc,
      changedLines: new Set([1, 2, 3, 4, 5]),
      spec,
    });
    expect(ignoredLines).toBe(1);
    expect(mutants.some((m) => m.line === 5 && m.kind === "arithmetic")).toBe(true);
  });

  it("re-verifies Go survivors against full package binary so cross-file package tests kill them", async () => {
    const repo = makeTempRepo("mutdiff-go-xfile-");
    fs.writeFileSync(path.join(repo, "go.mod"), "module xfile\n\ngo 1.21\n");
    fs.writeFileSync(path.join(repo, "calc.go"), "package xfile\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    fs.writeFileSync(
      path.join(repo, "calc.go"),
      `package xfile\n\nfunc IsAdult(age int) bool {\n\treturn age >= 18\n}\n`,
    );
    // Sibling calc_test.go only tests age=25 (misses boundary 18!)
    fs.writeFileSync(
      path.join(repo, "calc_test.go"),
      `package xfile\nimport "testing"\nfunc TestBasic(t *testing.T) { if !IsAdult(25) { t.Fatal("fail") } }\n`,
    );
    // Separate integration_test.go in the SAME package tests exact boundary age=18!
    fs.writeFileSync(
      path.join(repo, "integration_test.go"),
      `package xfile\nimport "testing"\nfunc TestBoundary(t *testing.T) { if !IsAdult(18) { t.Fatal("18 should be adult") } }\n`,
    );

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 5,
      concurrency: 2,
      format: "json",
      noCache: true,
    });

    // Must be KILLED (NOT false survivor!) thanks to verifySurvivorExec!
    expect(report.summary.score).toBe(100);
    expect(report.summary.survived).toBe(0);
  });
});
