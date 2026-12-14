import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import { loadProjectConfig, matchesExcludeGlobs, mergeConfigWithOptions } from "../src/config.js";

const dirs: string[] = [];

function makeTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mutdiff-config-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("project config loader & precedence (#7)", () => {
  it("merges CLI flags > .mutdiffrc.json > package.json#mutdiff > built-in defaults", () => {
    const dir = makeTempProject({
      "package.json": JSON.stringify({
        name: "demo",
        mutdiff: {
          minScore: 60,
          maxMutants: 40,
          testCmd: "npm run test:pkg",
          concurrency: 2,
          exclude: ["dist/**"],
        },
      }),
      ".mutdiffrc.json": JSON.stringify({
        minScore: 80,
        maxMutants: 50,
        exclude: ["**/*.generated.ts", "migrations/**"],
      }),
    });

    const config = loadProjectConfig(dir);
    expect(config).toEqual({
      minScore: 80,
      maxMutants: 50,
      testCmd: "npm run test:pkg",
      concurrency: 2,
      exclude: ["**/*.generated.ts", "migrations/**"],
    });

    const { options, explicitFlags } = parseArgs(["--min-score", "95", "--concurrency", "4"]);
    const merged = mergeConfigWithOptions(options, explicitFlags, config);
    expect(merged.minScore).toBe(95);
    expect(merged.concurrency).toBe(4);
    expect(merged.maxMutants).toBe(50);
    expect(merged.testCmd).toBe("npm run test:pkg");
    expect(merged.exclude).toEqual(["**/*.generated.ts", "migrations/**"]);
  });

  it("throws a clear error on invalid JSON in .mutdiffrc.json or package.json", () => {
    const badRcDir = makeTempProject({
      ".mutdiffrc.json": "{ invalid json",
    });
    expect(() => loadProjectConfig(badRcDir)).toThrow(/Invalid JSON in .*\.mutdiffrc\.json/);

    const badPkgDir = makeTempProject({
      "package.json": "{ invalid json",
    });
    expect(() => loadProjectConfig(badPkgDir)).toThrow(/Invalid JSON in .*package\.json/);
  });

  it("matches exclude glob patterns against repo-relative POSIX paths", () => {
    const patterns = ["**/*.generated.ts", "migrations/**", "src/*.d.ts"];
    expect(matchesExcludeGlobs("src/api/client.generated.ts", patterns)).toBe(true);
    expect(matchesExcludeGlobs("migrations/001_init.sql", patterns)).toBe(true);
    expect(matchesExcludeGlobs("src/env.d.ts", patterns)).toBe(true);
    expect(matchesExcludeGlobs("src/app.ts", patterns)).toBe(false);
  });

  it("loads repo-root config and lets a subdirectory config override it", () => {
    const repoRoot = makeTempProject({
      ".mutdiffrc.json": JSON.stringify({
        minScore: 75,
        maxMutants: 30,
        testCmd: "npm test",
      }),
    });
    execFileSync("git", ["init"], { cwd: repoRoot, stdio: "ignore" });
    const subDir = path.join(repoRoot, "packages", "api");
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(
      path.join(subDir, ".mutdiffrc.json"),
      JSON.stringify({
        minScore: 90,
        exclude: ["**/*.gen.ts"],
      }),
    );

    expect(loadProjectConfig(subDir)).toEqual({
      minScore: 90,
      maxMutants: 30,
      testCmd: "npm test",
      exclude: ["**/*.gen.ts"],
    });
  });
});
