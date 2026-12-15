import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { runCommandAsync } from "../src/engine/exec.js";
import { detectAndPrepareRunner } from "../src/runners/detect.js";
import type { RunnerDetectContext } from "../src/runners/types.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(pkg: object) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mutdiff js "));
  dirs.push(repoRoot);
  const cwd = path.join(repoRoot, "packages", "app");
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify(pkg));
  const absPath = path.join(cwd, "index.ts");
  const ctx: RunnerDetectContext = {
    repoRoot,
    changedTestFiles: [],
    mutants: [{ absPath, language: "typescript" } as RunnerDetectContext["mutants"][number]],
  };
  return { ctx, cwd };
}

it.each([
  ["mocha", ".mocharc.json", "--bail"],
  ["ava", "ava.config.mjs", "--fail-fast"],
])("runs the hoisted %s binary from the package directory", async (name, config, flag) => {
  const { ctx, cwd } = fixture({});
  fs.writeFileSync(path.join(cwd, config), "");
  const modules = path.join(ctx.repoRoot, "node_modules");
  const bin = path.join(modules, ".bin", name);
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  const program = '#!/usr/bin/env node\nconsole.log(JSON.stringify(process.argv.slice(2)));\n';
  if (process.platform === "win32") {
    fs.mkdirSync(path.join(modules, name));
    fs.writeFileSync(bin + ".cmd", "");
    fs.writeFileSync(path.join(modules, name, "package.json"), JSON.stringify({ bin: { [name]: "cli.cjs" } }));
    fs.writeFileSync(path.join(modules, name, "cli.cjs"), program);
  } else {
    fs.writeFileSync(bin, program, { mode: 0o755 });
  }
  const runner = await detectAndPrepareRunner(ctx);
  expect(runner.name).toBe(name);
  expect(runner.exec.cwd).toBe(cwd);
  expect(runner.exec.shell).toBeFalsy();
  const result = await runCommandAsync(runner.exec, {}, 5000);
  expect(result.exitCode).toBe(0);
  expect(result.output.trim()).toBe(JSON.stringify([flag]));
});

it.each(["mocha", "ava"])("detects %s from devDependencies without a config", async (name) => {
  const { ctx } = fixture({ devDependencies: { [name]: "*" } });
  const runner = await detectAndPrepareRunner(ctx);
  expect(runner.name).toBe(name);
  expect(runner.exec.args).toEqual(["--no-install", name, name === "mocha" ? "--bail" : "--fail-fast"]);
});

it("keeps the package script fallback without a runner signal", async () => {
  const { ctx } = fixture({ scripts: { test: "node --test" } });
  expect((await detectAndPrepareRunner(ctx)).exec.cmd).toBe("npm");
});
