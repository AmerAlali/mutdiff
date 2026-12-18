import fs from "node:fs";
import path from "node:path";
import { findGitRoot } from "./diff/git-diff.js";
import type { MutdiffOptions } from "./types.js";

export interface MutdiffConfig {
  minScore?: number;
  maxMutants?: number;
  testCmd?: string;
  exclude?: string[];
  concurrency?: number;
}

function readJsonConfigFile(filePath: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new Error(`Failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("root value must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function validateConfig(raw: Record<string, unknown>, source: string): MutdiffConfig {
  const config: MutdiffConfig = {};

  if (raw.minScore !== undefined) {
    if (typeof raw.minScore !== "number" || !Number.isFinite(raw.minScore) || raw.minScore < 0 || raw.minScore > 100) {
      throw new Error(`Invalid "minScore" in ${source}: expected a number between 0 and 100`);
    }
    config.minScore = raw.minScore;
  }

  if (raw.maxMutants !== undefined) {
    if (typeof raw.maxMutants !== "number" || !Number.isSafeInteger(raw.maxMutants) || raw.maxMutants < 1) {
      throw new Error(`Invalid "maxMutants" in ${source}: expected a positive integer`);
    }
    config.maxMutants = raw.maxMutants;
  }

  if (raw.concurrency !== undefined) {
    if (typeof raw.concurrency !== "number" || !Number.isSafeInteger(raw.concurrency) || raw.concurrency < 1) {
      throw new Error(`Invalid "concurrency" in ${source}: expected a positive integer`);
    }
    config.concurrency = raw.concurrency;
  }

  if (raw.testCmd !== undefined) {
    if (typeof raw.testCmd !== "string" || raw.testCmd.trim().length === 0) {
      throw new Error(`Invalid "testCmd" in ${source}: expected a non-empty string`);
    }
    config.testCmd = raw.testCmd;
  }

  if (raw.exclude !== undefined) {
    if (!Array.isArray(raw.exclude) || raw.exclude.some((item) => typeof item !== "string")) {
      throw new Error(`Invalid "exclude" in ${source}: expected an array of glob strings`);
    }
    config.exclude = raw.exclude;
  }

  return config;
}

function loadConfigFromDir(dir: string): MutdiffConfig {
  const pkgPath = path.join(dir, "package.json");
  let pkgConfig: MutdiffConfig = {};
  if (fs.existsSync(pkgPath)) {
    const pkgJson = readJsonConfigFile(pkgPath);
    if (pkgJson.mutdiff !== undefined) {
      if (!pkgJson.mutdiff || typeof pkgJson.mutdiff !== "object" || Array.isArray(pkgJson.mutdiff)) {
        throw new Error(`Invalid "mutdiff" field in ${pkgPath}: expected a JSON object`);
      }
      pkgConfig = validateConfig(pkgJson.mutdiff as Record<string, unknown>, `${pkgPath}#mutdiff`);
    }
  }

  const rcPath = path.join(dir, ".mutdiffrc.json");
  let rcConfig: MutdiffConfig = {};
  if (fs.existsSync(rcPath)) {
    rcConfig = validateConfig(readJsonConfigFile(rcPath), rcPath);
  }

  return {
    ...pkgConfig,
    ...rcConfig,
  };
}

/**
 * Load project config from `.mutdiffrc.json` and `package.json#mutdiff`.
 * When `cwd` is inside a subdirectory of a git repo, loads the repo-root config
 * first and lets the subdirectory config override it.
 */
export function loadProjectConfig(cwd: string): MutdiffConfig {
  const resolvedCwd = path.resolve(cwd);
  let repoRoot = resolvedCwd;
  try {
    repoRoot = path.resolve(findGitRoot(resolvedCwd));
  } catch {
    repoRoot = resolvedCwd;
  }

  const rootConfig = loadConfigFromDir(repoRoot);
  if (resolvedCwd === repoRoot) {
    return rootConfig;
  }
  const subConfig = loadConfigFromDir(resolvedCwd);
  return {
    ...rootConfig,
    ...subConfig,
  };
}

/**
 * Merge project config with parsed CLI options.
 * Precedence: explicit CLI flags > `.mutdiffrc.json` > `package.json#mutdiff` > built-in defaults.
 */
export function mergeConfigWithOptions(
  cliOptions: MutdiffOptions,
  explicitFlags: Set<string>,
  config: MutdiffConfig,
): MutdiffOptions {
  return {
    ...cliOptions,
    minScore: explicitFlags.has("minScore") ? cliOptions.minScore : (config.minScore ?? cliOptions.minScore),
    maxMutants: explicitFlags.has("maxMutants") ? cliOptions.maxMutants : (config.maxMutants ?? cliOptions.maxMutants),
    concurrency: explicitFlags.has("concurrency") ? cliOptions.concurrency : (config.concurrency ?? cliOptions.concurrency),
    testCmd: explicitFlags.has("testCmd") ? cliOptions.testCmd : (config.testCmd ?? cliOptions.testCmd),
    exclude: explicitFlags.has("exclude") ? cliOptions.exclude : (config.exclude ?? cliOptions.exclude),
  };
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let regex = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 2;
        } else {
          regex += ".*";
          i += 1;
        }
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
  }
  regex += "$";
  return new RegExp(regex);
}

/** Return true if a repo-relative POSIX path matches any exclude glob pattern. */
export function matchesExcludeGlobs(relPath: string, patterns: string[]): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  return patterns.some((pattern) => globToRegExp(pattern).test(normalized));
}
