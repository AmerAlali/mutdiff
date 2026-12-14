import type { MutantKind, MutdiffReport, Severity } from "../types.js";

type SarifLevel = "error" | "warning" | "note";

function mapSeverityToSarifLevel(severity: Severity): SarifLevel {
  switch (severity) {
    case "CRITICAL":
      return "error";
    case "HIGH":
      return "warning";
    case "MEDIUM":
      return "note";
  }
}

export function formatSarifReport(report: MutdiffReport): string {
  const survived = report.results.filter((r) => r.status === "SURVIVED");
  const seenRules = new Map<MutantKind, { id: string; name: string; shortDescription: { text: string } }>();

  const results = survived.map((r) => {
    const { mutant } = r;
    const ruleId = `mutdiff/${mutant.kind}`;
    if (!seenRules.has(mutant.kind)) {
      seenRules.set(mutant.kind, {
        id: ruleId,
        name: mutant.kind,
        shortDescription: {
          text: `Surviving ${mutant.kind} mutation`,
        },
      });
    }

    return {
      ruleId,
      level: mapSeverityToSarifLevel(mutant.severity),
      message: {
        text: `Surviving ${mutant.severity} mutant (${mutant.kind}): ${mutant.description} (\`${mutant.originalCode}\` -> \`${mutant.mutatedCode}\`)`,
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: mutant.file.replace(/\\/g, "/"),
            },
            region: {
              startLine: mutant.line,
              startColumn: Math.max(1, mutant.column),
            },
          },
        },
      ],
    };
  });

  return JSON.stringify(
    {
      $schema: "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/json/sarif-schema-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "mutdiff",
              version: report.version,
              informationUri: "https://github.com/AmerAlali/mutdiff",
              rules: [...seenRules.values()],
            },
          },
          results,
        },
      ],
    },
    null,
    2,
  );
}
