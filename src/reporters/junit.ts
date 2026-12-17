import type { MutdiffReport } from "../types.js";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatJunitReport(report: MutdiffReport): string {
  const failures = report.results.filter((r) => r.status === "SURVIVED").length;
  const errors = report.results.filter(
    (r) => r.status === "ERROR" || r.status === "TIMEOUT",
  ).length;
  const skipped = report.results.filter((r) => r.status === "SKIPPED").length;
  const totalTime = (report.results.reduce((sum, r) => sum + r.durationMs, 0) / 1000).toFixed(3);
  const cases = report.results.map((r) => {
    const m = r.mutant;
    const name = escapeXml(`${m.file}:${m.line} ${m.description}`);
    const classname = escapeXml(m.file);
    const detail = escapeXml(
      `${m.description}\nOriginal: ${m.originalCode}\nMutated: ${m.mutatedCode}`,
    );
    if (r.status === "SURVIVED") {
      return `    <testcase classname="${classname}" name="${name}" time="${(r.durationMs / 1000).toFixed(3)}">\n      <failure message="Mutant survived">${detail}</failure>\n    </testcase>`;
    }
    if (r.status === "ERROR" || r.status === "TIMEOUT") {
      return `    <testcase classname="${classname}" name="${name}" time="${(r.durationMs / 1000).toFixed(3)}">\n      <error message="${r.status}">${detail}</error>\n    </testcase>`;
    }
    if (r.status === "SKIPPED") {
      return `    <testcase classname="${classname}" name="${name}" time="${(r.durationMs / 1000).toFixed(3)}">\n      <skipped/>\n    </testcase>`;
    }
    return `    <testcase classname="${classname}" name="${name}" time="${(r.durationMs / 1000).toFixed(3)}"/>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites tests="${report.results.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${totalTime}">`,
    `  <testsuite name="mutdiff" tests="${report.results.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${totalTime}">`,
    ...cases,
    "  </testsuite>",
    "</testsuites>",
    "",
  ].join("\n");
}
