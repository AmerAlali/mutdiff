#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  generateCompletionScript,
  isValidCompletionShell,
  VALID_COMPLETION_SHELLS,
  type CompletionShell,
} from "./commands/completion.js";
import { runInitCommands, VALID_INIT_TARGETS, type InitTarget } from "./commands/init.js";
import { promptInitTargets } from "./commands/init-prompt.js";
import { loadProjectConfig, mergeConfigWithOptions } from "./config.js";
import { findGitRoot } from "./diff/git-diff.js";
import { MUTDIFF_VERSION, runMutdiff } from "./engine/runner.js";
import { listSupportedLanguages } from "./languages/registry.js";
import { formatAgentReport, formatClaudeStopHook, formatJsonReport } from "./reporters/agent.js";
import { formatGitHubAnnotations, formatMarkdownReport } from "./reporters/markdown.js";
import { formatSarifReport } from "./reporters/sarif.js";
import { formatJunitReport } from "./reporters/junit.js";
import { createTerminalProgress, formatTerminalReport } from "./reporters/terminal.js";
import type { MutdiffOptions, OutputFormat } from "./types.js";

const HELP_TEXT = `
mutdiff v${MUTDIFF_VERSION} — Diff-only mutation testing across 12 languages to kill AI test theater.

USAGE
  mutdiff [options]
  mutdiff init [targets...]          # Interactive picker if no target given
  mutdiff languages
  mutdiff completion <bash|zsh|fish> # Emit shell autocomplete script

INIT TARGETS
  claude | codex | agy | opencode | cursor | copilot | agents | github-action | all

DIFF SCOPE (default: working-tree changes vs HEAD)
  --cwd <dir>          Repository/working directory (default: current directory)
  --base <ref>         Diff against a git branch/ref (e.g. origin/main)
  --commit <sha>       Diff a specific commit (<sha>~1..<sha>)
  --staged             Only inspect staged changes (git diff --cached)
  --files <a,b>        Mutate explicit file path(s) instead of git diff
  --filter <substr>    Restrict diff files to paths matching substring
  --exclude <glob>     Exclude files matching glob pattern (repeatable, overrides config)

EXECUTION
  --test-cmd <cmd>     Custom test command (auto-detected by default)
  --test-cwd <dir>     Working directory for the test command
  --max <n>            Max mutants to test, prioritized by severity (default: 25)
  --concurrency <n>    Parallel worker count (default: min(CPUs, 6))
  --min-score <pct>    Exit non-zero if mutation score < pct (0–100, CI gate)
  --dry-run            List candidate mutants without running tests
  --no-cache           Ignore .mutdiff/cache.json
  --no-schemata        Run each mutant isolated instead of compile-once schemata

OUTPUT
  --agent              Token-lean JSON prompt for AI coding agents
  --hook <claude>      Native agent Stop hook output (exits 2 & blocks on survivors)
  --json               Full machine-readable JSON report
  --markdown           GitHub Pull Request markdown summary
  --sarif              SARIF 2.1.0 JSON for GitHub Code Scanning
  --junit              JUnit XML report for CI test reporters
  --format <fmt>       Output format: terminal | agent | json | markdown | sarif | junit
  --annotations        Emit GitHub Actions inline PR diff annotations (::warning / ::error)
  -v, --verbose        Show killed mutants and per-mutant timings
  -h, --help           Show this help message
  -V, --version        Show version

EXAMPLES
  npx mutdiff                                 # Test your current working-tree diff
  npx mutdiff --base origin/main              # Test all changes on your PR branch
  npx mutdiff --agent                         # Feed surviving mutants back to Claude Code
  npx mutdiff --min-score 80 --markdown       # Enforce 80% score in CI & output PR markdown
  npx mutdiff init claude                     # Install Claude Code /mutdiff skill
  npx mutdiff completion zsh                  # Print zsh autocomplete script
`;

function parsePositiveInt(raw: string, flag: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid integer value for ${flag}: "${raw}" (expected a positive integer)`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new Error(`Invalid integer value for ${flag}: "${raw}" (must be >= 1)`);
  }
  return n;
}

function parseScorePct(raw: string, flag: string): number {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid percentage for ${flag}: "${raw}" (expected a number between 0 and 100, e.g. 80)`);
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new Error(`Invalid percentage for ${flag}: "${raw}" (must be between 0 and 100)`);
  }
  return n;
}

function expandEqualsFlags(argv: string[]): string[] {
  const expanded: string[] = [];
  for (const token of argv) {
    if (token.startsWith("--") && token.includes("=")) {
      const idx = token.indexOf("=");
      expanded.push(token.slice(0, idx), token.slice(idx + 1));
    } else {
      expanded.push(token);
    }
  }
  return expanded;
}

function defaultOptions(): MutdiffOptions {
  const cpuCount = os.cpus().length || 2;
  return {
    cwd: process.cwd(),
    maxMutants: 25,
    concurrency: Math.max(1, Math.min(cpuCount, 6)),
    format: "terminal",
    verbose: false,
  };
}

export function parseArgs(rawArgv: string[]): {
  subcommand: "run" | "init" | "languages" | "completion" | "help" | "version";
  initTargets: InitTarget[];
  completionShell?: CompletionShell;
  options: MutdiffOptions;
  explicitFlags: Set<string>;
} {
  const argv = expandEqualsFlags(rawArgv);
  const first = argv[0];
  const emptyFlags = new Set<string>();

  if (first === "-h" || first === "--help") {
    return { subcommand: "help", initTargets: [], options: defaultOptions(), explicitFlags: emptyFlags };
  }
  if (first === "--version" || first === "-V") {
    return { subcommand: "version", initTargets: [], options: defaultOptions(), explicitFlags: emptyFlags };
  }
  if (first === "languages") {
    return { subcommand: "languages", initTargets: [], options: defaultOptions(), explicitFlags: emptyFlags };
  }
  if (first === "completion") {
    const rest = argv.slice(1);
    if (rest.includes("-h") || rest.includes("--help")) {
      return { subcommand: "help", initTargets: [], options: defaultOptions(), explicitFlags: emptyFlags };
    }
    if (rest.length === 0) {
      throw new Error(
        `Missing shell argument for completion. Usage: mutdiff completion <${VALID_COMPLETION_SHELLS.join("|")}>`,
      );
    }
    if (rest.length > 1) {
      throw new Error(
        `Too many arguments for completion. Usage: mutdiff completion <${VALID_COMPLETION_SHELLS.join("|")}>`,
      );
    }
    const shell = rest[0]!;
    if (!isValidCompletionShell(shell)) {
      throw new Error(
        `Unsupported shell "${shell}". Supported shells: ${VALID_COMPLETION_SHELLS.join(", ")}.`,
      );
    }
    return {
      subcommand: "completion",
      initTargets: [],
      completionShell: shell,
      options: defaultOptions(),
      explicitFlags: emptyFlags,
    };
  }
  if (first === "init") {
    const rest = argv.slice(1);
    if (rest.includes("-h") || rest.includes("--help")) {
      return { subcommand: "help", initTargets: [], options: defaultOptions(), explicitFlags: emptyFlags };
    }
    const initTargets: InitTarget[] = [];
    for (const rawTarget of rest) {
      if (!(VALID_INIT_TARGETS as readonly string[]).includes(rawTarget)) {
        throw new Error(
          `Unknown init target "${rawTarget}". Valid targets: ${VALID_INIT_TARGETS.join(", ")}.`,
        );
      }
      initTargets.push(rawTarget as InitTarget);
    }
    return { subcommand: "init", initTargets, options: defaultOptions(), explicitFlags: emptyFlags };
  }

  const opts = defaultOptions();
  const explicitFlags = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const val = argv[++i];
      if (val === undefined) throw new Error(`Missing value for flag ${arg}`);
      return val;
    };

    switch (arg) {
      case "--cwd":
        opts.cwd = next();
        break;
      case "--base":
      case "--since":
        opts.base = next();
        break;
      case "--commit":
        opts.commit = next();
        break;
      case "--staged":
      case "--cached":
        opts.staged = true;
        break;
      case "--files":
        opts.files = next()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        break;
      case "--filter":
      case "--prefix":
        opts.filter = next();
        break;
      case "--exclude": {
        const pattern = next();
        if (pattern.trim().length === 0) {
          throw new Error(`Invalid value for ${arg}: expected a non-empty glob pattern`);
        }
        opts.exclude = [...(opts.exclude ?? []), pattern];
        explicitFlags.add("exclude");
        break;
      }
      case "--test-cmd":
        opts.testCmd = next();
        explicitFlags.add("testCmd");
        break;
      case "--test-cwd":
        opts.testCwd = next();
        break;
      case "--max":
      case "--max-mutants":
        opts.maxMutants = parsePositiveInt(next(), arg);
        explicitFlags.add("maxMutants");
        break;
      case "--concurrency":
      case "-j":
        opts.concurrency = parsePositiveInt(next(), arg);
        explicitFlags.add("concurrency");
        break;
      case "--min-score":
        opts.minScore = parseScorePct(next(), arg);
        explicitFlags.add("minScore");
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--no-cache":
        opts.noCache = true;
        break;
      case "--no-schemata":
        opts.noSchemata = true;
        break;
      case "--agent":
        opts.format = "agent";
        break;
      case "--hook": {
        const h = next();
        if (h !== "claude") {
          throw new Error(`Unknown hook "${h}". Supported hooks: claude.`);
        }
        opts.hook = "claude";
        break;
      }
      case "--annotations":
        opts.annotations = true;
        break;
      case "--json":
        opts.format = "json";
        break;
      case "--markdown":
      case "--md":
        opts.format = "markdown";
        break;
      case "--sarif":
        opts.format = "sarif";
        break;
      case "--junit":
        opts.format = "junit";
        break;
      case "--format": {
        const fmt = next();
        const valid: readonly OutputFormat[] = ["terminal", "agent", "json", "markdown", "sarif", "junit"];
        if (!(valid as readonly string[]).includes(fmt)) {
          throw new Error(`Unknown format "${fmt}". Supported formats: ${valid.join(", ")}.`);
        }
        opts.format = fmt as OutputFormat;
        break;
      }
      case "-v":
      case "--verbose":
        opts.verbose = true;
        break;
      case "-h":
      case "--help":
        return { subcommand: "help", initTargets: [], options: opts, explicitFlags };
      case "-V":
      case "--version":
        return { subcommand: "version", initTargets: [], options: opts, explicitFlags };
      default:
        throw new Error(`Unknown option: ${arg}. Run \`mutdiff --help\` for usage.`);
    }
  }

  return { subcommand: "run", initTargets: [], options: opts, explicitFlags };
}

async function readClaudeHookStdin(): Promise<{ stop_hook_active?: boolean }> {
  if (process.stdin.isTTY) return {};
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      process.stdin.pause();
      resolve({});
    }, 150);
    process.stdin.on("data", (buf) => chunks.push(Buffer.from(buf)));
    process.stdin.on("end", () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as { stop_hook_active?: boolean });
      } catch {
        resolve({});
      }
    });
    process.stdin.on("error", () => {
      clearTimeout(timer);
      resolve({});
    });
    process.stdin.resume();
  });
}

async function main() {
  const {
    subcommand,
    initTargets,
    completionShell,
    options: parsedOptions,
    explicitFlags,
  } = parseArgs(process.argv.slice(2));
  const options =
    subcommand === "run"
      ? mergeConfigWithOptions(parsedOptions, explicitFlags, loadProjectConfig(parsedOptions.cwd))
      : parsedOptions;

  // Prevent infinite Stop-hook loops when Claude Code already blocked once in this turn
  if (subcommand === "run" && options.hook === "claude") {
    const hookInput = await readClaudeHookStdin();
    if (hookInput.stop_hook_active) {
      return;
    }
  }

  if (subcommand === "help") {
    console.log(HELP_TEXT.trim());
    return;
  }

  if (subcommand === "version") {
    console.log(MUTDIFF_VERSION);
    return;
  }

  if (subcommand === "languages") {
    console.log("Supported languages (Tree-sitter WASM, zero native compilation):\n");
    for (const lang of listSupportedLanguages()) {
      const schemata = lang.supportsBooleanSchemata ? "schemata+isolated" : "isolated";
      console.log(
        `  ${lang.displayName.padEnd(14)} ${lang.extensions.join(", ").padEnd(28)} [${schemata}]`,
      );
    }
    return;
  }

  if (subcommand === "completion") {
    console.log(generateCompletionScript(completionShell!));
    return;
  }

  if (subcommand === "init") {
    const repoRoot = findGitRoot(process.cwd());
    let targets = initTargets;
    if (targets.length === 0) {
      if (process.stdin.isTTY && process.stdout.isTTY) {
        const chosen = await promptInitTargets(repoRoot);
        if (!chosen || chosen.length === 0) {
          console.log("Cancelled.");
          return;
        }
        targets = chosen;
      } else {
        // Non-interactive fallback (CI / piped / AI agent) never hangs waiting for stdin
        targets = ["all"];
      }
    }
    const created = runInitCommands(repoRoot, targets);
    if (created.length === 0) {
      console.log("mutdiff integration already configured.");
    } else {
      console.log("Installed mutdiff integrations:");
      for (const f of created) console.log(`  ✓ ${f}`);
    }
    return;
  }

  const showProgress =
    options.format === "terminal" && !options.hook && !options.dryRun;
  const report = await runMutdiff({
    ...options,
    onProgress: createTerminalProgress(showProgress),
  });

  // Native Claude Code Stop hook mode: block with exit code 2 on survivors, exit 0 silently on pass/no-mutants
  if (options.hook === "claude") {
    const payload = formatClaudeStopHook(report);
    if (payload) {
      console.log(payload);
      process.exitCode = 2;
    }
    return;
  }

  if (options.format === "agent") {
    console.log(formatAgentReport(report));
  } else if (options.format === "json") {
    console.log(formatJsonReport(report));
  } else if (options.format === "markdown") {
    console.log(formatMarkdownReport(report));
  } else if (options.format === "sarif") {
    console.log(formatSarifReport(report));
  } else if (options.format === "junit") {
    console.log(formatJunitReport(report));
  } else {
    console.log(formatTerminalReport(report, Boolean(options.verbose)));
  }

  const emitAnnotations =
    Boolean(options.annotations) ||
    (process.env.GITHUB_ACTIONS === "true" &&
      options.format !== "json" &&
      options.format !== "agent" &&
      options.format !== "sarif" && options.format !== "junit");
  if (emitAnnotations && !options.dryRun) {
    const ann = formatGitHubAnnotations(report);
    if (ann) {
      // Write annotations to stderr when stdout is Markdown so redirected PR comment files stay pure Markdown
      if (options.format === "markdown") {
        process.stderr.write(`${ann}\n`);
      } else {
        console.log(ann);
      }
    }
  }

  if (
    !options.dryRun &&
    options.minScore !== undefined &&
    report.summary.tested > 0 &&
    report.summary.score < options.minScore
  ) {
    process.exitCode = 1;
  }
}

// Only auto-run when invoked as CLI entrypoint (handles `npx`/symlinked `.bin/mutdiff` cleanly)
function isDirectExecution(): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`mutdiff error: ${msg}`);
    process.exit(1);
  });
}
