import { describe, expect, it } from "vitest";
import { formatJunitReport } from "../src/reporters/junit.js";
import type { Mutant, MutdiffReport } from "../src/types.js";

function mutant(description: string): Mutant {
  return {
    id: "m1", file: "src/a.ts", line: 3, column: 1, endLine: 3, endColumn: 5,
    kind: "conditional", originalCode: "a < b", mutatedCode: "a <= b",
    description, severity: "high",
  };
}

function report(): MutdiffReport {
  return {
    results: [
      { mutant: mutant("survived <x> & \"y\""), status: "SURVIVED", durationMs: 1, testCommand: "npm test" },
      { mutant: mutant("killed"), status: "KILLED", durationMs: 1, testCommand: "npm test" },
      { mutant: mutant("skipped"), status: "SKIPPED", durationMs: 0, testCommand: "npm test" },
    ],
    summary: { total: 3, killed: 1, survived: 1, timeout: 0, skipped: 1, error: 0, score: 50, durationMs: 2 },
    changedFiles: ["src/a.ts"],
  };
}

describe("formatJunitReport", () => {
  it("maps survived to failure, killed to pass, skipped to skipped", () => {
    const xml = formatJunitReport(report());
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('tests="3" failures="1" errors="0" skipped="1"');
    expect(xml).toContain("<failure");
    expect(xml).toContain("<skipped/>");
  });
  it("escapes XML in names and details", () => {
    const xml = formatJunitReport(report());
    expect(xml).toContain("&lt;x&gt; &amp; &quot;y&quot;");
    expect(xml).not.toContain("<x>");
  });
});
