import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import { formatSarifReport } from "../src/reporters/sarif.js";
import type { Mutant, MutdiffReport } from "../src/types.js";

function makeMutant(overrides: Partial<Mutant>): Mutant {
  return {
    id: "1",
    fingerprint: "fp1",
    file: "src/auth.ts",
    absPath: "/repo/src/auth.ts",
    language: "typescript",
    line: 42,
    column: 7,
    startIndex: 0,
    endIndex: 10,
    severity: "CRITICAL",
    kind: "guard-bypass",
    originalCode: "if (!ok) return",
    mutatedCode: "if (false) return",
    sourceLine: "if (!ok) return",
    mutatedLine: "if (false) return",
    codeContext: "if (!ok) return",
    suppressionSyntax: "// mutdiff-ignore",
    description: "Bypass auth guard",
    isBooleanExpr: true,
    ...overrides,
  };
}

describe("SARIF 2.1.0 reporter (#6)", () => {
  it("maps surviving mutants by severity and deduplicates rules", () => {
    const report: MutdiffReport = {
      version: "0.1.0",
      repoRoot: "/repo",
      diffRef: "HEAD",
      summary: {
        tested: 4,
        totalCandidates: 4,
        truncated: 0,
        ignoredLines: 0,
        killed: 1,
        survived: 3,
        timedOut: 0,
        errors: 0,
        cachedHits: 0,
        waves: 1,
        score: 25,
        baselineMs: 10,
        totalMs: 100,
        runnerName: "vitest",
        usedSchemata: false,
        reverseResolvedFromTests: false,
      },
      results: [
        { mutant: makeMutant({ id: "1", severity: "CRITICAL", kind: "guard-bypass" }), status: "SURVIVED", durationMs: 10, cached: false },
        { mutant: makeMutant({ id: "2", severity: "HIGH", kind: "equality", file: "src\\sub\\file.ts", line: 50, column: 0, originalCode: "a === b", mutatedCode: "a !== b" }), status: "SURVIVED", durationMs: 10, cached: false },
        { mutant: makeMutant({ id: "3", severity: "MEDIUM", kind: "arithmetic", line: 60 }), status: "SURVIVED", durationMs: 10, cached: false },
        { mutant: makeMutant({ id: "4", severity: "HIGH", kind: "equality", line: 70 }), status: "KILLED", durationMs: 10, cached: false },
      ],
    };

    const parsed = JSON.parse(formatSarifReport(report));
    expect(parsed.version).toBe("2.1.0");
    expect(parsed.runs).toHaveLength(1);
    expect(parsed.runs[0].tool.driver.name).toBe("mutdiff");
    expect(parsed.runs[0].tool.driver.rules.map((r: { id: string }) => r.id)).toEqual([
      "mutdiff/guard-bypass",
      "mutdiff/equality",
      "mutdiff/arithmetic",
    ]);

    expect(parsed.runs[0].results).toHaveLength(3);
    expect(parsed.runs[0].results[0]).toMatchObject({
      ruleId: "mutdiff/guard-bypass",
      level: "error",
      locations: [{ physicalLocation: { artifactLocation: { uri: "src/auth.ts" }, region: { startLine: 42, startColumn: 7 } } }],
    });
    expect(parsed.runs[0].results[1]).toMatchObject({
      level: "warning",
      locations: [{ physicalLocation: { artifactLocation: { uri: "src/sub/file.ts" }, region: { startLine: 50, startColumn: 1 } } }],
    });
    expect(parsed.runs[0].results[2].level).toBe("note");
  });

  it("supports --format sarif and --sarif in parseArgs", () => {
    expect(parseArgs(["--format", "sarif"]).options.format).toBe("sarif");
    expect(parseArgs(["--sarif"]).options.format).toBe("sarif");
  });
});
