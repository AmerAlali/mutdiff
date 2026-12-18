import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractMutantsWithStats, SEVERITY_RANK } from "../ast/mutators.js";
import { matchesExcludeGlobs } from "../config.js";
import { collectDiffSelection, describeDiffRef, findGitRoot } from "../diff/git-diff.js";
import { getLanguageForFile } from "../languages/registry.js";
import {
  applySchemataToSource,
  applySingleMutantToSource,
  canUseSchemataForMutants,
  partitionIntoSchemataWaves,
} from "../languages/schemata.js";
import { detectAndPrepareRunner } from "../runners/detect.js";
import type {
  Mutant,
  MutantResult,
  MutdiffOptions,
  MutdiffReport,
  SupportedLanguageId,
} from "../types.js";
import { AtomicBackupManager } from "./backup.js";
import { hashContent, VerdictCache } from "./cache.js";
import { runCommandAsync, runWorkerPool } from "./exec.js";

function loadPackageVersion(): string {
  try {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 4; i++) {
      const candidate = path.join(dir, "package.json");
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as {
          name?: string;
          version?: string;
        };
        if (parsed.name === "mutdiff" && parsed.version) return parsed.version;
      }
      dir = path.dirname(dir);
    }
  } catch {
    // Fallback below
  }
  return "0.1.3";
}

export const MUTDIFF_VERSION: string = loadPackageVersion();

function hashWorkspaceState(repoRoot: string): string {
  const h = crypto.createHash("sha256");
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    h.update(`HEAD:${head}\n`);
  } catch {
    h.update("HEAD:none\n");
  }

  try {
    const status = execFileSync(
      "git",
      ["-c", "core.quotePath=false", "status", "--porcelain", "-uall"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    for (const rawLine of status.split(/\r?\n/)) {
      if (!rawLine || rawLine.length < 4) continue;
      const filePart = rawLine.slice(3).trim();
      const rel = filePart.includes(" -> ") ? filePart.split(" -> ").pop()! : filePart;
      if (rel.startsWith(".mutdiff/") || rel === ".mutdiff") continue;
      h.update(rawLine).update("\0");
      const abs = path.join(repoRoot, rel);
      try {
        const stat = fs.statSync(abs);
        if (stat.isFile() && stat.size < 2 * 1024 * 1024) {
          h.update(fs.readFileSync(abs));
        }
      } catch {
        // Deleted or unreadable file already reflected by status code
      }
    }
  } catch {
    h.update(String(Date.now()));
  }

  return h.digest("hex").slice(0, 16);
}

function findNearestMarkerDir(startDir: string, stopDir: string, markers: string[]): string {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopDir);
  while (true) {
    for (const marker of markers) {
      if (fs.existsSync(path.join(cur, marker))) return cur;
    }
    if (cur === stop || path.dirname(cur) === cur) break;
    cur = path.dirname(cur);
  }
  return stop;
}

function languageFamily(lang: SupportedLanguageId): string {
  if (lang === "typescript" || lang === "tsx" || lang === "javascript") return "js";
  if (lang === "java" || lang === "kotlin") return "jvm";
  return lang;
}

function mutantGroupKey(m: Mutant, repoRoot: string): string {
  const fam = languageFamily(m.language);
  const dir = path.dirname(m.absPath);
  if (fam === "js") return `js:${findNearestMarkerDir(dir, repoRoot, ["package.json", "deno.json", "deno.jsonc"])}`;
  if (fam === "go") return `go:${dir}`;
  if (fam === "rust") return `rust:${findNearestMarkerDir(dir, repoRoot, ["Cargo.toml"])}`;
  if (fam === "python") {
    return `python:${findNearestMarkerDir(dir, repoRoot, ["pyproject.toml", "setup.py", "pytest.ini"])}`;
  }
  if (fam === "jvm") {
    return `jvm:${findNearestMarkerDir(dir, repoRoot, ["pom.xml", "build.gradle", "build.gradle.kts"])}`;
  }
  if (fam === "ruby") return `ruby:${findNearestMarkerDir(dir, repoRoot, ["Gemfile", "Rakefile"])}`;
  if (fam === "php") return `php:${findNearestMarkerDir(dir, repoRoot, ["composer.json", "phpunit.xml"])}`;
  if (fam === "swift") return `swift:${findNearestMarkerDir(dir, repoRoot, ["Package.swift"])}`;
  return `${fam}:${repoRoot}`;
}

function summarizeResults(params: {
  results: MutantResult[];
  totalCandidates: number;
  ignoredLines: number;
  waves: number;
  baselineMs: number;
  totalMs: number;
  runnerName: string;
  usedSchemata: boolean;
  reverseResolvedFromTests: boolean;
}) {
  const {
    results,
    totalCandidates,
    ignoredLines,
    waves,
    baselineMs,
    totalMs,
    runnerName,
    usedSchemata,
    reverseResolvedFromTests,
  } = params;
  const tested = results.length;
  const timedOut = results.filter((r) => r.status === "TIMEOUT").length;
  const killed = results.filter((r) => r.status === "KILLED" || r.status === "TIMEOUT").length;
  const survived = results.filter((r) => r.status === "SURVIVED").length;
  const errors = results.filter((r) => r.status === "ERROR").length;
  const skipped = results.filter((r) => r.status === "SKIPPED").length;
  const cachedHits = results.filter((r) => r.cached).length;
  const effectiveDenominator = tested - errors - skipped;
  const score =
    effectiveDenominator > 0 ? Math.round((killed / effectiveDenominator) * 100) : 100;

  return {
    tested,
    totalCandidates,
    truncated: Math.max(0, totalCandidates - tested),
    ignoredLines,
    killed,
    survived,
    timedOut,
    errors,
    cachedHits,
    waves,
    score,
    baselineMs,
    totalMs,
    runnerName,
    usedSchemata,
    reverseResolvedFromTests,
  };
}

interface ProgressTracker {
  total: number;
  completed: number;
  killed: number;
  survived: number;
  startedAt: number;
  emit: (phase: "parsing" | "preparing" | "running" | "done", detail?: string) => void;
  record: (status: MutantResult["status"]) => void;
}

interface WaveOutcome {
  results: Map<number, MutantResult>;
  runnerName: string;
  usedSchemata: boolean;
  baselineMs: number;
}

async function executeNonOverlappingWave(params: {
  waveItems: Array<{ mutant: Mutant; globalIndex: number }>;
  repoRoot: string;
  options: MutdiffOptions;
  changedTestFiles: string[];
  fileSources: Map<string, string>;
  fileHashes: Map<string, string>;
  cache: VerdictCache;
  workspaceStateHash: string;
  progress: ProgressTracker;
}): Promise<WaveOutcome> {
  const {
    waveItems,
    repoRoot,
    options,
    changedTestFiles,
    fileSources,
    fileHashes,
    cache,
    workspaceStateHash,
    progress,
  } = params;

  const waveMutants = waveItems.map((g) => g.mutant);
  const backups = new AtomicBackupManager();
  let preparedRunner: Awaited<ReturnType<typeof detectAndPrepareRunner>> | null = null;
  let usedSchemata = false;
  let baselineMs = 0;

  try {
    const wantSchemata = !options.noSchemata && canUseSchemataForMutants(waveMutants);
    const isCompiledLang = waveMutants.some(
      (m) => m.language === "go" || m.language === "rust",
    );

    const injectSchemata = () => {
      const byFile = new Map<string, Mutant[]>();
      for (const m of waveMutants) {
        if (!byFile.has(m.absPath)) byFile.set(m.absPath, []);
        byFile.get(m.absPath)!.push(m);
      }
      for (const [absPath, fileMutants] of byFile.entries()) {
        const orig = fileSources.get(absPath)!;
        const patched = applySchemataToSource(orig, fileMutants);
        backups.write(absPath, patched);
      }
      usedSchemata = true;
    };

    progress.emit("preparing", isCompiledLang ? "compiling schemata" : "detecting runner");

    if (wantSchemata && isCompiledLang) {
      try {
        injectSchemata();
      } catch {
        backups.restoreAll();
        usedSchemata = false;
      }
    }

    try {
      preparedRunner = await detectAndPrepareRunner({
        repoRoot,
        mutants: waveMutants,
        changedTestFiles,
        customCmd: options.testCmd,
        customCwd: options.testCwd,
      });
    } catch (err) {
      if (usedSchemata) {
        backups.restoreAll();
        usedSchemata = false;
        preparedRunner = await detectAndPrepareRunner({
          repoRoot,
          mutants: waveMutants,
          changedTestFiles,
          customCmd: options.testCmd,
          customCwd: options.testCwd,
        });
      } else {
        throw err;
      }
    }

    if (preparedRunner.cleanup) {
      backups.registerCleanup(preparedRunner.cleanup);
    }

    const resultsByGlobalIndex = new Map<number, MutantResult>();
    const toRun: Array<{ mutant: Mutant; globalIndex: number; cacheKey: string }> = [];

    for (const item of waveItems) {
      const fHash = fileHashes.get(item.mutant.absPath) ?? "";
      const cKey = cache.makeKey(
        fHash,
        item.mutant.fingerprint,
        preparedRunner.cacheKey,
        workspaceStateHash,
      );
      const cached = options.noCache ? null : cache.get(cKey);
      if (cached && (cached.status === "KILLED" || cached.status === "TIMEOUT")) {
        resultsByGlobalIndex.set(item.globalIndex, {
          mutant: item.mutant,
          status: cached.status,
          durationMs: 0,
          cached: true,
        });
        progress.record(cached.status);
      } else {
        toRun.push({ mutant: item.mutant, globalIndex: item.globalIndex, cacheKey: cKey });
      }
    }

    if (toRun.length > 0) {
      if (wantSchemata && !usedSchemata && !isCompiledLang && preparedRunner.supportsSchemata !== false) {
        injectSchemata();
      }

      const baseRes = await runCommandAsync(
        preparedRunner.exec,
        { __MUTDIFF_ID: "0" },
        60_000,
      );
      baselineMs = baseRes.durationMs;

      if (baseRes.exitCode !== 0) {
        if (usedSchemata) {
          backups.restoreAll();
          usedSchemata = false;
          if (isCompiledLang) {
            preparedRunner.cleanup?.();
            preparedRunner = await detectAndPrepareRunner({
              repoRoot,
              mutants: waveMutants,
              changedTestFiles,
              customCmd: options.testCmd,
              customCwd: options.testCwd,
            });
            if (preparedRunner.cleanup) backups.registerCleanup(preparedRunner.cleanup);
          }
          const cleanBase = await runCommandAsync(preparedRunner.exec, {}, 60_000);
          baselineMs = cleanBase.durationMs;
          if (cleanBase.exitCode !== 0) {
            throw new Error(
              `Baseline test suite failed BEFORE any mutations (exit ${cleanBase.exitCode}). Fix failing tests first.\n${cleanBase.output.slice(-800)}`,
            );
          }
        } else {
          throw new Error(
            `Baseline test suite failed BEFORE any mutations (exit ${baseRes.exitCode}). Fix failing tests first.\n${baseRes.output.slice(-800)}`,
          );
        }
      }

      const effectiveConcurrency =
        usedSchemata && preparedRunner.supportsParallel ? options.concurrency : 1;
      const timeoutMs = Math.max(
        baselineMs * Math.max(4, effectiveConcurrency * 2),
        5000,
      );

      if (usedSchemata) {
        const ran = await runWorkerPool(toRun, effectiveConcurrency, async (item) => {
          let res = await runCommandAsync(
            preparedRunner!.exec,
            { __MUTDIFF_ID: item.mutant.id },
            timeoutMs,
          );
          // If a narrow targeted runner (e.g. Go sibling -test.run) reports SURVIVED,
          // re-verify against the broader package binary to eliminate false survivors!
          if (!res.timedOut && res.exitCode === 0 && preparedRunner!.verifySurvivorExec) {
            res = await runCommandAsync(
              preparedRunner!.verifySurvivorExec,
              { __MUTDIFF_ID: item.mutant.id },
              Math.max(timeoutMs * 3, 15_000),
            );
          }
          const status = res.timedOut
            ? "TIMEOUT"
            : res.exitCode !== 0
              ? "KILLED"
              : "SURVIVED";
          cache.set(item.cacheKey, status, res.durationMs);
          progress.record(status);
          return {
            globalIndex: item.globalIndex,
            result: {
              mutant: item.mutant,
              status,
              durationMs: res.durationMs,
              cached: false,
            } satisfies MutantResult,
          };
        });
        for (const r of ran) resultsByGlobalIndex.set(r.globalIndex, r.result);
      } else {
        for (const item of toRun) {
          const orig = fileSources.get(item.mutant.absPath)!;
          const mutated = applySingleMutantToSource(orig, item.mutant);
          backups.write(item.mutant.absPath, mutated);

          let runSpec = preparedRunner.exec;
          let tempCleanup: (() => void) | undefined;
          if (isCompiledLang && !options.testCmd) {
            try {
              const singleRunner = await detectAndPrepareRunner({
                repoRoot,
                mutants: [item.mutant],
                changedTestFiles,
                customCwd: options.testCwd,
              });
              runSpec = singleRunner.exec;
              tempCleanup = singleRunner.cleanup;
            } catch (compileErr) {
              backups.restoreFile(item.mutant.absPath);
              resultsByGlobalIndex.set(item.globalIndex, {
                mutant: item.mutant,
                status: "ERROR",
                durationMs: 0,
                cached: false,
                errorSnippet: String(compileErr).slice(0, 300),
              });
              progress.record("ERROR");
              continue;
            }
          }

          try {
            const res = await runCommandAsync(runSpec, {}, timeoutMs);
            const status = res.timedOut
              ? "TIMEOUT"
              : res.exitCode !== 0
                ? "KILLED"
                : "SURVIVED";
            cache.set(item.cacheKey, status, res.durationMs);
            progress.record(status);
            resultsByGlobalIndex.set(item.globalIndex, {
              mutant: item.mutant,
              status,
              durationMs: res.durationMs,
              cached: false,
            });
          } finally {
            tempCleanup?.();
            backups.restoreFile(item.mutant.absPath);
          }
        }
      }
    }

    return {
      results: resultsByGlobalIndex,
      runnerName: preparedRunner.name,
      usedSchemata,
      baselineMs,
    };
  } finally {
    backups.dispose();
  }
}

export async function runMutdiff(options: MutdiffOptions): Promise<MutdiffReport> {
  const totalStart = Date.now();
  const repoRoot = findGitRoot(options.cwd);
  const diffQuery = {
    repoRoot,
    cwd: options.cwd,
    base: options.base,
    commit: options.commit,
    staged: options.staged,
    files: options.files,
    filter: options.filter,
  };
  const diffRef = describeDiffRef(diffQuery);

  options.onProgress?.({
    phase: "parsing",
    completed: 0,
    total: 0,
    killed: 0,
    survived: 0,
    elapsedMs: 0,
    detail: "parsing git diff & AST",
  });

  const selection = collectDiffSelection(diffQuery);

  const allCandidates: Mutant[] = [];
  const fileHashes = new Map<string, string>();
  const fileSources = new Map<string, string>();
  let totalIgnoredLines = 0;

  for (const change of selection.changes) {
    if (options.exclude && options.exclude.length > 0 && matchesExcludeGlobs(change.file, options.exclude)) {
      continue;
    }
    const spec = getLanguageForFile(change.file);
    if (!spec) continue;
    const absPath = path.join(repoRoot, change.file);
    if (!fs.existsSync(absPath)) continue;

    const source = fs.readFileSync(absPath, "utf8");
    fileSources.set(absPath, source);
    fileHashes.set(absPath, hashContent(source));

    const { mutants: fileMutants, ignoredLines } = await extractMutantsWithStats({
      file: change.file,
      absPath,
      source,
      changedLines: change.lines,
      spec,
    });
    totalIgnoredLines += ignoredLines;
    allCandidates.push(...fileMutants);
  }

  allCandidates.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    if (a.line !== b.line) return a.line - b.line;
    return a.startIndex - b.startIndex;
  });

  const totalCandidates = allCandidates.length;
  const selected = allCandidates.slice(0, options.maxMutants);
  selected.forEach((m, idx) => {
    m.id = String(idx + 1);
  });

  if (selected.length === 0) {
    options.onProgress?.({
      phase: "done",
      completed: 0,
      total: 0,
      killed: 0,
      survived: 0,
      elapsedMs: Date.now() - totalStart,
    });
    return {
      version: MUTDIFF_VERSION,
      repoRoot,
      diffRef,
      summary: summarizeResults({
        results: [],
        totalCandidates: 0,
        ignoredLines: totalIgnoredLines,
        waves: 0,
        baselineMs: 0,
        totalMs: Date.now() - totalStart,
        runnerName: "none",
        usedSchemata: false,
        reverseResolvedFromTests: selection.reverseResolvedFromTests,
      }),
      results: [],
    };
  }

  if (options.dryRun) {
    const dryResults: MutantResult[] = selected.map((mutant) => ({
      mutant,
      status: "SKIPPED",
      durationMs: 0,
      cached: false,
    }));
    options.onProgress?.({
      phase: "done",
      completed: selected.length,
      total: selected.length,
      killed: 0,
      survived: 0,
      elapsedMs: Date.now() - totalStart,
    });
    return {
      version: MUTDIFF_VERSION,
      repoRoot,
      diffRef,
      summary: summarizeResults({
        results: dryResults,
        totalCandidates,
        ignoredLines: totalIgnoredLines,
        waves: 0,
        baselineMs: 0,
        totalMs: Date.now() - totalStart,
        runnerName: "dry-run",
        usedSchemata: false,
        reverseResolvedFromTests: selection.reverseResolvedFromTests,
      }),
      results: dryResults,
    };
  }

  const progress: ProgressTracker = {
    total: selected.length,
    completed: 0,
    killed: 0,
    survived: 0,
    startedAt: totalStart,
    emit(phase, detail) {
      options.onProgress?.({
        phase,
        completed: this.completed,
        total: this.total,
        killed: this.killed,
        survived: this.survived,
        elapsedMs: Date.now() - this.startedAt,
        detail,
      });
    },
    record(status) {
      this.completed++;
      if (status === "KILLED" || status === "TIMEOUT") this.killed++;
      else if (status === "SURVIVED") this.survived++;
      this.emit("running");
    },
  };

  // Group by language/workspace, then partition each group into minimal non-overlapping schemata waves
  // so outer `if` guards AND inner boundary/equality/logic mutants ALL run cleanly!
  const groups = new Map<string, Array<{ mutant: Mutant; globalIndex: number }>>();
  selected.forEach((mutant, globalIndex) => {
    const key = options.testCmd ? "custom" : mutantGroupKey(mutant, repoRoot);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ mutant, globalIndex });
  });

  const cache = new VerdictCache(repoRoot, Boolean(options.noCache));
  const workspaceStateHash = hashWorkspaceState(repoRoot);

  const mergedResults = new Map<number, MutantResult>();
  const runnerNameSet = new Set<string>();
  let anySchemata = false;
  let totalBaselineMs = 0;
  let totalWaves = 0;

  for (const groupItems of groups.values()) {
    const waves = partitionIntoSchemataWaves(groupItems);
    for (const waveItems of waves) {
      totalWaves++;
      const outcome = await executeNonOverlappingWave({
        waveItems,
        repoRoot,
        options,
        changedTestFiles: selection.changedTestFiles,
        fileSources,
        fileHashes,
        cache,
        workspaceStateHash,
        progress,
      });
      for (const [idx, res] of outcome.results.entries()) {
        mergedResults.set(idx, res);
      }
      runnerNameSet.add(outcome.runnerName);
      if (outcome.usedSchemata) anySchemata = true;
      totalBaselineMs += outcome.baselineMs;
    }
  }

  cache.save();
  progress.emit("done");

  const orderedResults = selected.map((_, idx) => mergedResults.get(idx)!);
  return {
    version: MUTDIFF_VERSION,
    repoRoot,
    diffRef,
    summary: summarizeResults({
      results: orderedResults,
      totalCandidates,
      ignoredLines: totalIgnoredLines,
      waves: totalWaves,
      baselineMs: totalBaselineMs,
      totalMs: Date.now() - totalStart,
      runnerName: [...runnerNameSet].join(" + "),
      usedSchemata: anySchemata,
      reverseResolvedFromTests: selection.reverseResolvedFromTests,
    }),
    results: orderedResults,
  };
}
