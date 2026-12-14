import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { DiffChange, DiffSelection } from "../types.js";
import { isTestFile, resolveSourcesFromChangedTests } from "./test-resolver.js";

export function findGitRoot(cwd: string): string {
  try {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return out || path.resolve(cwd);
  } catch {
    return path.resolve(cwd);
  }
}

export function normalizePosix(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function validateGitRef(ref: string, flagName: string): string {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith("-")) {
    throw new Error(`Invalid git ref for ${flagName}: "${ref}" (refs cannot be empty or start with "-")`);
  }
  return trimmed;
}

/**
 * Parse unified diff output (`git diff -U0 --src-prefix=a/ --dst-prefix=b/`) into
 * a list of changed files and 1-based line numbers.
 * Tracks diff header state so added lines containing `+++ b/...` cannot spoof filenames.
 */
export function parseUnifiedDiff(rawDiff: string): DiffChange[] {
  const byFile = new Map<string, Set<number>>();
  let currentFile: string | null = null;
  let expectingPlusHeader = false;

  for (const line of rawDiff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      currentFile = null;
      expectingPlusHeader = false;
      continue;
    }
    if (line.startsWith("--- ")) {
      expectingPlusHeader = true;
      continue;
    }
    if (expectingPlusHeader && line.startsWith("+++ ")) {
      expectingPlusHeader = false;
      if (line === "+++ /dev/null") {
        currentFile = null;
      } else if (line.startsWith("+++ b/")) {
        currentFile = normalizePosix(line.slice(6).trim());
        if (!byFile.has(currentFile)) {
          byFile.set(currentFile, new Set<number>());
        }
      }
      continue;
    }
    expectingPlusHeader = false;

    if (currentFile && line.startsWith("@@ ")) {
      const match = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
      if (match) {
        const start = Number(match[1]);
        const count = match[2] === undefined ? 1 : Number(match[2]);
        const lineSet = byFile.get(currentFile)!;
        if (count === 0) {
          if (start > 0) lineSet.add(start);
        } else {
          for (let ln = start; ln < start + count; ln++) {
            lineSet.add(ln);
          }
        }
      }
    }
  }

  return [...byFile.entries()]
    .filter(([, lines]) => lines.size > 0)
    .map(([file, lines]) => ({ file, lines }));
}

export interface GitDiffQuery {
  repoRoot: string;
  cwd?: string;
  base?: string;
  commit?: string;
  staged?: boolean;
  files?: string[];
  filter?: string;
}

export function describeDiffRef(q: GitDiffQuery): string {
  if (q.files && q.files.length > 0) return `files(${q.files.length})`;
  if (q.commit) return `commit:${q.commit}`;
  if (q.staged) return "staged";
  if (q.base) return `${q.base}...HEAD`;
  return "working-tree";
}

function getUntrackedFiles(repoRoot: string): string[] {
  try {
    const out = execFileSync(
      "git",
      ["-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    return out
      .split(/\r?\n/)
      .map((s) => normalizePosix(s.trim()))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function allLinesOfFile(absPath: string): Set<number> {
  const lines = new Set<number>();
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return lines;
  const content = fs.readFileSync(absPath, "utf8");
  const total = content.split(/\r?\n/).length;
  for (let i = 1; i <= total; i++) lines.add(i);
  return lines;
}

function runGitDiff(repoRoot: string, diffArgs: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-ext-diff",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "-U0",
      ...diffArgs,
    ],
    {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

/**
 * Collect changed files & lines from git (or explicit `--files`), including reverse-resolving
 * source files when the diff only modified test files.
 */
export function collectDiffSelection(query: GitDiffQuery): DiffSelection {
  const { repoRoot, cwd, base, commit, staged, files, filter } = query;
  const resolveBase = cwd ? path.resolve(cwd) : repoRoot;

  if (files && files.length > 0) {
    const changes: DiffChange[] = [];
    for (const f of files) {
      let abs = path.isAbsolute(f) ? f : path.resolve(resolveBase, f);
      if (!fs.existsSync(abs) && !path.isAbsolute(f)) {
        abs = path.resolve(repoRoot, f);
      }
      if (!fs.existsSync(abs)) continue;
      const rel = normalizePosix(path.relative(repoRoot, abs));
      changes.push({ file: rel, lines: allLinesOfFile(abs) });
    }
    return {
      changes,
      reverseResolvedFromTests: false,
      changedTestFiles: [],
    };
  }

  let rawDiff = "";
  if (commit) {
    const safeCommit = validateGitRef(commit, "--commit");
    let parent = `${safeCommit}~1`;
    try {
      execFileSync("git", ["rev-parse", "--verify", "--quiet", parent], {
        cwd: repoRoot,
        stdio: "ignore",
      });
    } catch {
      parent = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
    }
    try {
      rawDiff = runGitDiff(repoRoot, [`${parent}..${safeCommit}`, "--"]);
    } catch (err) {
      throw new Error(
        `Failed to diff commit "${safeCommit}". Verify the SHA exists (in CI, use fetch-depth: 0).\n${String(err)}`,
      );
    }
  } else if (staged) {
    rawDiff = runGitDiff(repoRoot, ["--cached", "--"]);
  } else if (base) {
    const safeBase = validateGitRef(base, "--base");
    try {
      rawDiff = runGitDiff(repoRoot, [`${safeBase}...HEAD`, "--"]);
    } catch (err) {
      throw new Error(
        `Failed to diff against base ref "${safeBase}". Make sure "${safeBase}" is fetched (in GitHub Actions, set actions/checkout with fetch-depth: 0).\n${String(err)}`,
      );
    }
  } else {
    // Working-tree mode: diff against HEAD; if unborn repo (no commits yet), diff staged + unstaged
    try {
      rawDiff = runGitDiff(repoRoot, ["HEAD", "--"]);
    } catch {
      const unstaged = runGitDiff(repoRoot, ["--"]);
      const cached = runGitDiff(repoRoot, ["--cached", "--"]);
      rawDiff = `${cached}\n${unstaged}`;
    }
  }

  let parsed = parseUnifiedDiff(rawDiff);

  if (!commit && !staged && !base) {
    const existing = new Set(parsed.map((c) => c.file));
    for (const untracked of getUntrackedFiles(repoRoot)) {
      if (!existing.has(untracked)) {
        const abs = path.join(repoRoot, untracked);
        parsed.push({ file: untracked, lines: allLinesOfFile(abs) });
      }
    }
  }

  if (filter) {
    const normFilter = normalizePosix(filter);
    parsed = parsed.filter((c) => c.file.includes(normFilter));
  }

  parsed = parsed.filter((c) => fs.existsSync(path.join(repoRoot, c.file)));

  const changedTestFiles = parsed.filter((c) => isTestFile(c.file)).map((c) => c.file);
  const sourceChanges = parsed.filter((c) => !isTestFile(c.file));

  if (sourceChanges.length === 0 && changedTestFiles.length > 0) {
    const resolvedSources = resolveSourcesFromChangedTests(repoRoot, changedTestFiles);
    const reverseChanges: DiffChange[] = resolvedSources.map((rel) => ({
      file: rel,
      lines: allLinesOfFile(path.join(repoRoot, rel)),
    }));
    return {
      changes: reverseChanges,
      reverseResolvedFromTests: reverseChanges.length > 0,
      changedTestFiles,
    };
  }

  return {
    changes: sourceChanges,
    reverseResolvedFromTests: false,
    changedTestFiles,
  };
}
