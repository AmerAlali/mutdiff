import type { MutdiffReport, ProgressEvent, Severity } from "../types.js";

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const useStderrTty = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR;

const c = {
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  bgRed: (s: string) => (useColor ? `\x1b[41m\x1b[37m\x1b[1m ${s} \x1b[0m` : `[${s}]`),
  bgYellow: (s: string) => (useColor ? `\x1b[43m\x1b[30m\x1b[1m ${s} \x1b[0m` : `[${s}]`),
  bgCyan: (s: string) => (useColor ? `\x1b[46m\x1b[30m\x1b[1m ${s} \x1b[0m` : `[${s}]`),
};

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/**
 * TTY-only live progress reporter on stderr (never pollutes stdout JSON/Markdown or non-TTY CI logs).
 */
export function createTerminalProgress(enabled: boolean): (ev: ProgressEvent) => void {
  if (!enabled || !useStderrTty) return () => {};
  let frame = 0;

  return (ev: ProgressEvent) => {
    if (ev.phase === "done") {
      process.stderr.write("\r\x1b[K");
      return;
    }
    const spin = SPINNER[frame++ % SPINNER.length]!;
    const secs = (ev.elapsedMs / 1000).toFixed(1);
    if (ev.phase === "parsing" || ev.phase === "preparing") {
      process.stderr.write(`\r\x1b[K\x1b[36m${spin}\x1b[0m mutdiff · ${ev.detail ?? ev.phase} (${secs}s)`);
    } else {
      process.stderr.write(
        `\r\x1b[K\x1b[36m${spin}\x1b[0m mutdiff · [${ev.completed}/${ev.total}] · \x1b[32m${ev.killed} killed\x1b[0m · \x1b[31m${ev.survived} survived\x1b[0m · ${secs}s`,
      );
    }
  };
}

function severityBadge(sev: Severity): string {
  if (sev === "CRITICAL") return c.bgRed("CRITICAL");
  if (sev === "HIGH") return c.bgYellow("  HIGH  ");
  return c.bgCyan(" MEDIUM ");
}

function progressBar(score: number, width = 24): string {
  const filled = Math.round((score / 100) * width);
  const empty = Math.max(0, width - filled);
  const bar = "█".repeat(filled) + "░".repeat(empty);
  if (score >= 80) return c.green(bar);
  if (score >= 50) return c.yellow(bar);
  return c.red(bar);
}

export function formatTerminalReport(report: MutdiffReport, verbose = false): string {
  const { summary, results, diffRef } = report;
  const lines: string[] = [];

  lines.push("");
  lines.push(
    `${c.bold("mutdiff")} ${c.dim(`v${report.version}`)} ${c.dim("·")} ${c.cyan(diffRef)} ${c.dim("·")} ${c.dim(summary.runnerName)}`,
  );

  if (summary.reverseResolvedFromTests) {
    lines.push(
      c.yellow("  ↳ Only test files changed in diff — reverse-resolved imported source files to verify assertions."),
    );
  }

  if (summary.tested === 0) {
    lines.push(c.dim("  No high-signal mutation sites found in this diff."));
    if (diffRef === "working-tree") {
      lines.push("");
      lines.push(c.dim("  Working tree clean? Try one of:"));
      lines.push(`    ${c.cyan("npx mutdiff --commit HEAD")}          ${c.dim("# Test your last commit")}`);
      lines.push(`    ${c.cyan("npx mutdiff --base origin/main")}     ${c.dim("# Test your whole branch")}`);
      lines.push(`    ${c.cyan("npx mutdiff --files src/auth.ts")}    ${c.dim("# Test a specific file")}`);
    }
    lines.push("");
    return lines.join("\n");
  }

  if (summary.runnerName === "dry-run") {
    lines.push(c.dim(`  Dry run: ${summary.tested} candidate high-signal mutants found:\n`));
    for (const r of results) {
      const m = r.mutant;
      const fnTag = m.enclosingFn ? c.dim(` in ${m.enclosingFn}()`) : "";
      lines.push(`  ${severityBadge(m.severity)} ${c.bold(`${m.file}:${m.line}`)}${fnTag} ${c.dim(`(${m.kind})`)}`);
      lines.push(`      ${c.red(`- ${m.sourceLine.trim()}`)}`);
      lines.push(`      ${c.green(`+ ${m.mutatedLine.trim()}`)}`);
    }
    if (summary.truncated > 0) {
      lines.push("");
      lines.push(
        c.dim(`  Showing top ${summary.tested} of ${summary.totalCandidates} mutants — pass --max ${summary.totalCandidates} to inspect all.`),
      );
    }
    lines.push("");
    return lines.join("\n");
  }

  const scoreStr = `${summary.score}%`;
  const coloredScore =
    summary.score >= 80 ? c.green(scoreStr) : summary.score >= 50 ? c.yellow(scoreStr) : c.red(scoreStr);
  const secs = (summary.totalMs / 1000).toFixed(2);
  const modeNote = summary.usedSchemata
    ? summary.waves > 1
      ? `schemata (${summary.waves} waves)`
      : "schemata"
    : "isolated";
  const cacheNote = summary.cachedHits > 0 ? `, ${summary.cachedHits} cached` : "";
  const timeoutNote = summary.timedOut > 0 ? `, ${summary.timedOut} timed out` : "";
  const errorNote = summary.errors > 0 ? `, ${summary.errors} errors` : "";

  lines.push(
    `  Score: ${progressBar(summary.score)} ${c.bold(coloredScore)}  ${c.dim(`(${summary.killed}/${summary.tested} killed, ${summary.survived} survived${timeoutNote}${errorNote} · ${secs}s · ${modeNote}${cacheNote})`)}`,
  );

  if (summary.truncated > 0) {
    lines.push(
      c.dim(`  Note: Evaluated top ${summary.tested} of ${summary.totalCandidates} mutants by severity (use --max ${summary.totalCandidates} to run all).`),
    );
  }
  if (summary.ignoredLines > 0) {
    lines.push(
      c.yellow(`  Note: ${summary.ignoredLines} changed line(s) suppressed with mutdiff-ignore.`),
    );
  }
  lines.push("");

  const survived = results.filter((r) => r.status === "SURVIVED");
  const errored = results.filter((r) => r.status === "ERROR");
  const killed = results.filter((r) => r.status === "KILLED" || r.status === "TIMEOUT");

  if (survived.length > 0) {
    lines.push(c.bold(c.red(`SURVIVING MUTANTS (${survived.length}) — Your tests STILL PASSED when we broke this:`)));
    lines.push("");
    for (const r of survived) {
      const m = r.mutant;
      const fnTag = m.enclosingFn ? c.dim(` in ${m.enclosingFn}()`) : "";
      lines.push(`  ${c.red("✗")} ${severityBadge(m.severity)} ${c.bold(`${m.file}:${m.line}`)}${fnTag} ${c.dim(`(${m.kind})`)}`);
      lines.push(`      ${c.red(`- ${m.sourceLine.trim()}`)}`);
      lines.push(`      ${c.yellow(`+ ${m.mutatedLine.trim()}`)}`);
    }
    lines.push("");
    lines.push(
      c.dim("  Tip: Run ") +
        c.cyan("mutdiff --agent") +
        c.dim(" to feed these surviving mutants straight back to Claude Code / Codex / AGY."),
    );
  } else {
    lines.push(c.green(c.bold("  ✓ All tested high-signal mutants killed! Your tests verified every changed branch.")));
  }

  if (errored.length > 0) {
    lines.push("");
    lines.push(c.yellow(`MUTANT ERRORS (${errored.length}) — Excluded from score:`));
    for (const r of errored) {
      lines.push(`  ${c.yellow("!")} ${r.mutant.file}:${r.mutant.line} (${r.mutant.kind}) — ${c.dim(r.errorSnippet ?? "compile/runner error")}`);
    }
  }

  if (verbose && killed.length > 0) {
    lines.push("");
    lines.push(c.dim(`KILLED MUTANTS (${killed.length}):`));
    for (const r of killed) {
      const m = r.mutant;
      const tag = r.cached ? "cached" : r.status === "TIMEOUT" ? "timeout" : `${r.durationMs}ms`;
      lines.push(`  ${c.green("✓")} ${c.dim(`[${m.severity.padEnd(8)}]`)} ${m.file}:${m.line} ${c.dim(`(${m.kind}, ${tag})`)}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}
