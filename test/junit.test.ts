import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import { formatJunitReport } from "../src/reporters/junit.js";
import type { Mutant, MutantResult, MutdiffReport } from "../src/types.js";

function makeMutant(overrides: Partial<Mutant> = {}): Mutant {
  return {
    id: "mut-1",
    fingerprint: "fp-1",
    file: "src/example.ts",
    absPath: "/tmp/repo/src/example.ts",
    language: "typescript",
    line: 3,
    column: 1,
    startIndex: 0,
    endIndex: 5,
    severity: "HIGH",
    kind: "boundary",
    originalCode: "a < b",
    mutatedCode: "a <= b",
    sourceLine: "if (a < b) return true;",
    mutatedLine: "if (a <= b) return true;",
    codeContext: "if (a < b) return true;",
    suppressionSyntax: "// mutdiff-ignore",
    description: 'survived <x> & "y"',
    isBooleanExpr: true,
    ...overrides,
  };
}

function result(overrides: Partial<MutantResult> = {}): MutantResult {
  return {
    mutant: makeMutant(),
    status: "SURVIVED",
    durationMs: 1500,
    cached: false,
    ...overrides,
  };
}

function report(): MutdiffReport {
  return {
    version: "0.1.3",
    repoRoot: "/tmp/repo",
    diffRef: "origin/main...HEAD",
    summary: {
      tested: 5,
      totalCandidates: 5,
      truncated: 0,
      ignoredLines: 0,
      killed: 1,
      survived: 1,
      timedOut: 1,
      errors: 1,
      cachedHits: 0,
      waves: 1,
      score: 50,
      baselineMs: 10,
      totalMs: 2500,
      runnerName: "npm",
      usedSchemata: false,
      reverseResolvedFromTests: false,
    },
    results: [
      result(),
      result({ mutant: makeMutant({ id: "mut-2", description: "killed" }), status: "KILLED", durationMs: 500 }),
      result({ mutant: makeMutant({ id: "mut-3", description: "skipped" }), status: "SKIPPED", durationMs: 0 }),
      result({ mutant: makeMutant({ id: "mut-4", description: "timed out" }), status: "TIMEOUT", durationMs: 400 }),
      result({ mutant: makeMutant({ id: "mut-5", description: "errored" }), status: "ERROR", durationMs: 100 }),
    ],
  };
}

describe("formatJunitReport", () => {
  it("maps survived, killed, skipped, timeout, and error with time attributes", () => {
    const xml = formatJunitReport(report());
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('tests="5" failures="1" errors="2" skipped="1" time="2.500"');
    expect(xml).toContain('time="1.500"');
    expect(xml).toContain('time="0.500"');
    expect(xml).toContain('<failure message="Mutant survived">');
    expect(xml).toContain('<error message="TIMEOUT">');
    expect(xml).toContain('<error message="ERROR">');
    expect(xml).toContain("<skipped/>");
  });

  it("escapes XML in names and details", () => {
    const xml = formatJunitReport(report());
    expect(xml).toContain("&lt;x&gt; &amp; &quot;y&quot;");
    expect(xml).toContain("a &lt; b");
    expect(xml).toContain("a &lt;= b");
  });
});

describe("junit CLI flags", () => {
  it("accepts --format junit", () => {
    expect(parseArgs(["--format", "junit"]).options.format).toBe("junit");
  });

  it("accepts --junit", () => {
    expect(parseArgs(["--junit"]).options.format).toBe("junit");
  });
});
