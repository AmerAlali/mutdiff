import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import { formatJunitReport } from "../src/reporters/junit.js";
import type { Mutant, MutantResult, MutdiffReport } from "../src/types.js";

function makeMutant(overrides: Partial<Mutant> = {}): Mutant {
  return {
    id: "mut-1",
    file: "src/example.ts",
    line: 3,
    column: 1,
    endLine: 3,
    endColumn: 20,
    kind: "conditional",
    originalCode: "a < b",
    mutatedCode: "a <= b",
    description: "survived <x> & \"y\"",
    severity: "high",
    ...overrides,
  };
}

function result(overrides: Partial<MutantResult> = {}): MutantResult {
  return {
    mutant: makeMutant(),
    status: "SURVIVED",
    durationMs: 1500,
    testCommand: "npm test",
    cached: false,
    ...overrides,
  };
}

function report(): MutdiffReport {
  return {
    version: 1,
    repoRoot: "/tmp/repo",
    diffRef: "origin/main...HEAD",
    summary: {
      tested: 3,
      totalCandidates: 3,
      truncated: 0,
      ignoredLines: 0,
      killed: 1,
      survived: 1,
      timedOut: 0,
      errors: 0,
      cachedHits: 0,
      waves: 1,
      score: 50,
      baselineMs: 10,
      totalMs: 2000,
      runnerName: "npm",
      usedSchemata: false,
      reverseResolvedFromTests: 0,
    },
    results: [
      result(),
      result({ mutant: makeMutant({ id: "mut-2", description: "killed" }), status: "KILLED", durationMs: 500 }),
      result({ mutant: makeMutant({ id: "mut-3", description: "skipped" }), status: "SKIPPED", durationMs: 0 }),
    ],
  };
}

describe("formatJunitReport", () => {
  it("maps survived to failure, killed to pass, skipped to skipped, with time attributes", () => {
    const xml = formatJunitReport(report());
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('tests="3" failures="1" errors="0" skipped="1" time="2.000"');
    expect(xml).toContain('time="1.500"');
    expect(xml).toContain('time="0.500"');
    expect(xml).toContain("<failure");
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
