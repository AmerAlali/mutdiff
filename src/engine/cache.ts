import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { MutantStatus } from "../types.js";

interface CacheEntry {
  status: MutantStatus;
  durationMs: number;
  updatedAt: number;
}

interface CacheSchema {
  version: number;
  entries: Record<string, CacheEntry>;
}

const CACHE_VERSION = 2;

export function hashContent(content: string): string {
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
}

/**
 * Persistent content-hash verdict cache (`.mutdiff/cache.json`) so repeated runs
 * while fixing surviving mutants finish in <1s.
 * Automatically writes `.mutdiff/.gitignore` so the cache never pollutes `git status`.
 */
export class VerdictCache {
  private readonly cacheDir: string;
  private readonly cachePath: string;
  private readonly disabled: boolean;
  private data: CacheSchema;
  private dirty = false;

  constructor(repoRoot: string, disabled = false) {
    this.cacheDir = path.join(repoRoot, ".mutdiff");
    this.cachePath = path.join(this.cacheDir, "cache.json");
    this.disabled = disabled;
    this.data = { version: CACHE_VERSION, entries: {} };
    if (!disabled) {
      this.load();
    }
  }

  private load(): void {
    if (!fs.existsSync(this.cachePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, "utf8")) as CacheSchema;
      if (parsed && parsed.version === CACHE_VERSION && parsed.entries) {
        this.data = parsed;
      }
    } catch {
      this.data = { version: CACHE_VERSION, entries: {} };
    }
  }

  makeKey(
    fileHash: string,
    mutantFingerprint: string,
    runnerKey: string,
    workspaceStateHash: string,
  ): string {
    return `${fileHash}:${mutantFingerprint}:${hashContent(runnerKey)}:${workspaceStateHash}`;
  }

  get(key: string): CacheEntry | null {
    if (this.disabled) return null;
    return this.data.entries[key] ?? null;
  }

  set(key: string, status: MutantStatus, durationMs: number): void {
    if (this.disabled) return;
    this.data.entries[key] = { status, durationMs, updatedAt: Date.now() };
    this.dirty = true;
  }

  save(): void {
    if (this.disabled || !this.dirty) return;
    fs.mkdirSync(this.cacheDir, { recursive: true });
    // Auto-create .mutdiff/.gitignore so `git status` stays 100% clean!
    const gitignorePath = path.join(this.cacheDir, ".gitignore");
    if (!fs.existsSync(gitignorePath)) {
      fs.writeFileSync(gitignorePath, "# Created automatically by mutdiff\n*\n", "utf8");
    }
    const keys = Object.keys(this.data.entries);
    if (keys.length > 2000) {
      const sorted = keys.sort(
        (a, b) => (this.data.entries[b]?.updatedAt ?? 0) - (this.data.entries[a]?.updatedAt ?? 0),
      );
      const next: Record<string, CacheEntry> = {};
      for (const k of sorted.slice(0, 1500)) {
        next[k] = this.data.entries[k]!;
      }
      this.data.entries = next;
    }
    fs.writeFileSync(this.cachePath, JSON.stringify(this.data, null, 2), "utf8");
    this.dirty = false;
  }
}
