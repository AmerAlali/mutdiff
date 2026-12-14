import type { MutdiffReport } from "../types.js";

/**
 * Token-lean structured JSON engineered for 1-turn AI coding agent closed loops
 * (Claude Code, Codex CLI, Antigravity, OpenCode, Cursor).
 * Includes ±2 lines of code context, enclosing function, and targeted re-verify command
 * so the agent can fix surviving mutants without wasting extra file-read tool calls.
 */
export function formatAgentReport(report: MutdiffReport): string {
  const { summary, results } = report;
  const isDryRun = summary.runnerName === "dry-run";
  const survived = results.filter((r) => r.status === "SURVIVED");
  const errored = results.filter((r) => r.status === "ERROR");

  if (isDryRun) {
    return JSON.stringify(
      {
        tool: "mutdiff",
        status: "DRY_RUN",
        total_candidates: summary.totalCandidates,
        truncated_mutants: summary.truncated,
        ignored_lines_in_diff: summary.ignoredLines,
        candidate_mutants: results.map((r) => ({
          severity: r.mutant.severity,
          kind: r.mutant.kind,
          location: `${r.mutant.file}:${r.mutant.line}`,
          enclosing_fn: r.mutant.enclosingFn ?? null,
          original: r.mutant.originalCode,
          mutated: r.mutant.mutatedCode,
        })),
      },
      null,
      2,
    );
  }

  if (summary.tested === 0) {
    return JSON.stringify(
      {
        tool: "mutdiff",
        status: "NO_MUTANTS",
        score_pct: null,
        tested: 0,
        ignored_lines_in_diff: summary.ignoredLines,
        duration_ms: summary.totalMs,
        instruction:
          "No high-signal mutation sites found in the selected diff. If your changes are already committed, re-run with `--base origin/main` or `--commit HEAD`, or target files directly with `--files <path>`.",
      },
      null,
      2,
    );
  }

function buildReverifyCmd(diffRef: string, affectedFiles: string[]): string {
  const base = ["npx", "--yes", "mutdiff", "--agent"];
  if (diffRef.startsWith("files(")) {
    if (affectedFiles.length > 0) base.push("--files", affectedFiles.join(","));
    return base.join(" ");
  }
  if (diffRef === "staged") {
    base.push("--staged");
  } else if (diffRef.startsWith("commit:")) {
    base.push("--commit", diffRef.slice("commit:".length));
  } else if (diffRef.endsWith("...HEAD")) {
    base.push("--base", diffRef.slice(0, -"...HEAD".length));
  }
  // Preserve diff hunk scoping AND narrow to the single surviving file when applicable!
  if (affectedFiles.length === 1) {
    base.push("--filter", affectedFiles[0]!);
  }
  return base.join(" ");
}

  const affectedFiles = [...new Set(survived.map((r) => r.mutant.file))];
  const reverifyCmd = buildReverifyCmd(report.diffRef, affectedFiles);

  const payload = {
    tool: "mutdiff",
    status: survived.length === 0 ? "PASS" : "WEAK_TESTS_DETECTED",
    score_pct: summary.score,
    tested: summary.tested,
    total_candidates: summary.totalCandidates,
    truncated_mutants: summary.truncated,
    ignored_lines_in_diff: summary.ignoredLines,
    killed: summary.killed,
    survived: summary.survived,
    errors: summary.errors,
    duration_ms: summary.totalMs,
    reverify_cmd: reverifyCmd,
    instruction:
      survived.length === 0
        ? "All tested diff mutants were killed by the test suite. No further test fixes needed."
        : "Each surviving mutant below proves a real bug injected into your changed code STILL PASSED the test suite. Add targeted, non-mocked assertions to kill CRITICAL and HIGH survivors (do NOT abuse `mutdiff-ignore` — ignored lines are reported in PR reviews), then re-run `reverify_cmd`.",
    surviving_mutants: survived.map((r) => ({
      severity: r.mutant.severity,
      kind: r.mutant.kind,
      location: `${r.mutant.file}:${r.mutant.line}`,
      enclosing_fn: r.mutant.enclosingFn ?? null,
      original: r.mutant.originalCode,
      mutated: r.mutant.mutatedCode,
      mutated_line: r.mutant.mutatedLine.trim(),
      code_context: r.mutant.codeContext,
      why: r.mutant.description,
      suppression_syntax: r.mutant.suppressionSyntax,
    })),
    ...(errored.length > 0
      ? {
          error_details: errored.map((r) => ({
            location: `${r.mutant.file}:${r.mutant.line}`,
            kind: r.mutant.kind,
            error: r.errorSnippet ?? "Execution error",
          })),
        }
      : {}),
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Format Claude Code native Stop-hook blocking payload (`{"decision":"block","reason":...}`).
 * Returns null when Claude should NOT be blocked (0 surviving mutants or no mutants in diff).
 */
export function formatClaudeStopHook(report: MutdiffReport): string | null {
  const survived = report.results.filter((r) => r.status === "SURVIVED");
  if (survived.length === 0) return null;

  const summaryLines = survived.slice(0, 8).map((r) => {
    const m = r.mutant;
    const fnTag = m.enclosingFn ? ` in ${m.enclosingFn}()` : "";
    return `- [${m.severity}] ${m.file}:${m.line}${fnTag} (${m.kind}): \`${m.originalCode}\` → \`${m.mutatedCode}\``;
  });

  const extra =
    survived.length > 8 ? `\n- ...and ${survived.length - 8} more surviving mutant(s).` : "";

  const reason = [
    `mutdiff caught ${survived.length} surviving mutant(s) (score ${report.summary.score}%, ${report.summary.killed}/${report.summary.tested} killed).`,
    `Your tests still passed when these changed lines were broken:`,
    ...summaryLines,
    extra,
    `Add targeted non-mocked assertions to kill these mutants, then re-run \`npx --yes mutdiff --agent\`.`,
  ]
    .filter(Boolean)
    .join("\n");

  return JSON.stringify({ decision: "block", reason }, null, 2);
}

export function formatJsonReport(report: MutdiffReport): string {
  return JSON.stringify(report, null, 2);
}
