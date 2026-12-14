import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runMutdiff } from "../src/engine/runner.js";

const tmpDirs: string[] = [];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@mutdiff.dev"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "mutdiff-test"], { cwd: dir });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("mutdiff End-to-End across real compilers & runtimes", () => {
  it("JS/Node: catches weak AI tests, verifies strong tests kill 100%, uses cache, and restores files cleanly", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-js-");

    fs.writeFileSync(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "demo", type: "module", scripts: { test: "node --test" } }),
    );
    fs.mkdirSync(path.join(repo, "src"));
    fs.writeFileSync(path.join(repo, "src/auth.js"), "export const v = 1;\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const authCode = [
      `export function canRefund(user, amount) {`,
      `  if (!user.isAdmin) return false;`,
      `  return amount >= 10;`,
      `}`,
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(repo, "src/auth.js"), authCode);

    fs.writeFileSync(
      path.join(repo, "src/auth.test.js"),
      [
        `import test from "node:test";`,
        `import assert from "node:assert/strict";`,
        `import { canRefund } from "./auth.js";`,
        `test("refunds for admin", () => {`,
        `  assert.equal(canRefund({ isAdmin: true }, 50), true);`,
        `});`,
      ].join("\n"),
    );

    const weakReport = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });

    expect(fs.readFileSync(path.join(repo, "src/auth.js"), "utf8")).toBe(authCode);
    expect(weakReport.summary.usedSchemata).toBe(true);
    expect(weakReport.summary.tested).toBeGreaterThanOrEqual(3);
    expect(weakReport.summary.survived).toBeGreaterThanOrEqual(2);
    expect(weakReport.summary.score).toBeLessThan(50);

    fs.writeFileSync(
      path.join(repo, "src/auth.test.js"),
      [
        `import test from "node:test";`,
        `import assert from "node:assert/strict";`,
        `import { canRefund } from "./auth.js";`,
        `test("rejects non-admin and checks boundary >= 10", () => {`,
        `  assert.equal(canRefund({ isAdmin: false }, 50), false);`,
        `  assert.equal(canRefund({ isAdmin: true }, 10), true);`,
        `  assert.equal(canRefund({ isAdmin: true }, 9), false);`,
        `});`,
      ].join("\n"),
    );

    const strongReport = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });
    expect(strongReport.summary.score).toBe(100);
    expect(strongReport.summary.survived).toBe(0);

    const cachedReport = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });
    expect(cachedReport.summary.cachedHits).toBe(strongReport.summary.tested);
    expect(cachedReport.summary.score).toBe(100);
  });

  it("reverse-resolves source files when ONLY test files changed in git diff", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-rev-");
    fs.writeFileSync(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "rev", type: "module", scripts: { test: "node --test" } }),
    );
    fs.writeFileSync(
      path.join(repo, "pricing.js"),
      `export function isFree(total) {\n  return total <= 0;\n}\n`,
    );
    fs.writeFileSync(
      path.join(repo, "pricing.test.js"),
      `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isFree } from "./pricing.js";\ntest("free", () => { assert.equal(isFree(0), true); assert.equal(isFree(1), false); });\n`,
    );
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    fs.writeFileSync(
      path.join(repo, "pricing.test.js"),
      `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isFree } from "./pricing.js";\ntest("weak", () => { assert.equal(isFree(-5), true); });\n`,
    );

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
      noCache: true,
    });

    expect(report.summary.reverseResolvedFromTests).toBe(true);
    expect(report.summary.tested).toBe(1);
    expect(report.summary.survived).toBe(1);
  });

  it("Python: runs Mutant Schemata cleanly on unittest", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-py-");
    fs.writeFileSync(path.join(repo, "gate.py"), "def ok(): return True\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const pyCode = [
      `def allow(is_admin, age):`,
      `    if not is_admin:`,
      `        return False`,
      `    return age >= 18`,
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(repo, "gate.py"), pyCode);
    fs.writeFileSync(
      path.join(repo, "test_gate.py"),
      [
        `import unittest`,
        `from gate import allow`,
        `class T(unittest.TestCase):`,
        `    def test_admin_only(self):`,
        `        self.assertFalse(allow(False, 25))`,
        `        self.assertTrue(allow(True, 25))`,
      ].join("\n"),
    );

    const report = await runMutdiff({
      cwd: repo,
      testCmd: "python3 -m unittest -f",
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });

    expect(fs.readFileSync(path.join(repo, "gate.py"), "utf8")).toBe(pyCode);
    expect(report.summary.usedSchemata).toBe(true);
    expect(report.summary.killed).toBe(3); // guard-bypass + negation + return-bool killed!
    expect(report.summary.survived).toBe(1); // boundary >= 18 survived!
  });

  it("Go: runs compile-once `go test -c` even with existing `os` import and `if :=` initializers", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-go-");
    fs.writeFileSync(path.join(repo, "go.mod"), "module demo\n\ngo 1.21\n");
    fs.writeFileSync(path.join(repo, "auth.go"), "package demo\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const goCode = [
      `package demo`,
      ``,
      `import "os"`,
      ``,
      `func CanEdit(isOwner bool, retries int) bool {`,
      `\t_ = os.Getenv("UNUSED")`,
      `\tif ok := isOwner; !ok {`,
      `\t\treturn false`,
      `\t}`,
      `\treturn retries >= 1`,
      `}`,
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(repo, "auth.go"), goCode);
    fs.writeFileSync(
      path.join(repo, "auth_test.go"),
      [
        `package demo`,
        `import "testing"`,
        `func TestCanEdit(t *testing.T) {`,
        `\tif CanEdit(false, 5) { t.Fatal("non-owner allowed") }`,
        `\tif !CanEdit(true, 5) { t.Fatal("owner denied") }`,
        `}`,
      ].join("\n"),
    );

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });

    expect(fs.readFileSync(path.join(repo, "auth.go"), "utf8")).toBe(goCode);
    expect(report.summary.runnerName).toContain("go test -c");
    expect(report.summary.usedSchemata).toBe(true);
    expect(report.summary.killed).toBe(3); // guard-bypass + negation + return-bool killed!
    expect(report.summary.survived).toBe(1); // boundary >= 1 survived!
  });

  it("Rust: runs compile-once binary Mutant Schemata via `cargo test --no-run`", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-rs-");
    fs.writeFileSync(
      path.join(repo, "Cargo.toml"),
      `[package]\nname = "mutdemo"\nversion = "0.1.0"\nedition = "2021"\n`,
    );
    fs.mkdirSync(path.join(repo, "src"));
    fs.writeFileSync(path.join(repo, "src/lib.rs"), "pub fn init() {}\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const rsCode = [
      `pub fn can_ship(verified: bool, items: usize) -> bool {`,
      `    if !verified {`,
      `        return false;`,
      `    }`,
      `    items >= 1`,
      `}`,
      ``,
      `#[cfg(test)]`,
      `mod tests {`,
      `    use super::*;`,
      `    #[test]`,
      `    fn checks_verified_only() {`,
      `        assert!(!can_ship(false, 5));`,
      `        assert!(can_ship(true, 5));`, // misses items == 1 boundary!
      `    }`,
      `}`,
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(repo, "src/lib.rs"), rsCode);

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });

    expect(fs.readFileSync(path.join(repo, "src/lib.rs"), "utf8")).toBe(rsCode);
    expect(report.summary.runnerName).toContain("compile-once");
    expect(report.summary.usedSchemata).toBe(true);
    expect(report.summary.killed).toBeGreaterThanOrEqual(1);
    expect(report.summary.survived).toBe(1); // items >= 1 -> items > 1 survived!
  }, 30_000);

  it("Ruby: runs Mutant Schemata cleanly via auto-detected ruby minitest", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-rb-");
    fs.mkdirSync(path.join(repo, "lib"));
    fs.mkdirSync(path.join(repo, "test"));
    fs.writeFileSync(path.join(repo, "lib/gate.rb"), "def ok; true; end\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const rbCode = [
      `def allow_access(is_admin, level)`,
      `  if !is_admin`,
      `    return false`,
      `  end`,
      `  level >= 5`,
      `end`,
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(repo, "lib/gate.rb"), rbCode);
    fs.writeFileSync(
      path.join(repo, "test/gate_test.rb"),
      [
        `require "minitest/autorun"`,
        `require "gate"`,
        `class GateTest < Minitest::Test`,
        `  def test_admin_check`,
        `    assert_equal false, allow_access(false, 10)`,
        `    assert_equal true, allow_access(true, 10)`, // misses boundary level == 5!
        `  end`,
        `end`,
      ].join("\n"),
    );

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
    });

    expect(fs.readFileSync(path.join(repo, "lib/gate.rb"), "utf8")).toBe(rbCode);
    expect(report.summary.runnerName).toBe("ruby minitest");
    expect(report.summary.usedSchemata).toBe(true);
    expect(report.summary.killed).toBeGreaterThanOrEqual(1);
    expect(report.summary.survived).toBe(1);
  });

  it("C++: runs isolated mode cleanly via clang++", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-cpp-");
    fs.writeFileSync(path.join(repo, "check.hpp"), "inline bool ok() { return true; }\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const cppCode = [
      `inline bool allow(bool isAdmin, int score) {`,
      `  if (!isAdmin) return false;`,
      `  return score >= 10;`,
      `}`,
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(repo, "check.hpp"), cppCode);
    fs.writeFileSync(
      path.join(repo, "main_test.cpp"),
      [
        `#include <cassert>`,
        `#include "check.hpp"`,
        `int main() {`,
        `  assert(!allow(false, 50));`,
        `  assert(allow(true, 50));`, // misses boundary score == 10!
        `  return 0;`,
        `}`,
      ].join("\n"),
    );

    const report = await runMutdiff({
      cwd: repo,
      testCmd: "clang++ -std=c++17 main_test.cpp -o /tmp/mutdiff_cpp_test && /tmp/mutdiff_cpp_test",
      maxMutants: 10,
      concurrency: 1,
      format: "json",
    });

    expect(fs.readFileSync(path.join(repo, "check.hpp"), "utf8")).toBe(cppCode);
    expect(report.summary.usedSchemata).toBe(false);
    expect(report.summary.killed).toBeGreaterThanOrEqual(1);
    expect(report.summary.survived).toBe(1);
  });

  it("Polyglot monorepo: runs BOTH JS and Go runners in a single diff cleanly", async () => {
    const repo = makeTempGitRepo("mutdiff-e2e-poly-");
    fs.mkdirSync(path.join(repo, "web"));
    fs.mkdirSync(path.join(repo, "api"));
    fs.writeFileSync(
      path.join(repo, "web/package.json"),
      JSON.stringify({ name: "web", type: "module", scripts: { test: "node --test" } }),
    );
    fs.writeFileSync(path.join(repo, "api/go.mod"), "module polyapi\n\ngo 1.21\n");
    fs.writeFileSync(path.join(repo, "web/fmt.js"), "export const x = 1;\n");
    fs.writeFileSync(path.join(repo, "api/rule.go"), "package polyapi\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    // Edit BOTH web/fmt.js (JS) AND api/rule.go (Go) in the same diff!
    fs.writeFileSync(
      path.join(repo, "web/fmt.js"),
      `export function isPositive(n) {\n  return n >= 1;\n}\n`,
    );
    fs.writeFileSync(
      path.join(repo, "web/fmt.test.js"),
      `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isPositive } from "./fmt.js";\ntest("pos", () => { assert.equal(isPositive(1), true); assert.equal(isPositive(0), false); });\n`,
    );
    fs.writeFileSync(
      path.join(repo, "api/rule.go"),
      `package polyapi\n\nfunc IsAdult(age int) bool {\n\treturn age >= 18\n}\n`,
    );
    fs.writeFileSync(
      path.join(repo, "api/rule_test.go"),
      `package polyapi\nimport "testing"\nfunc TestIsAdult(t *testing.T) { if !IsAdult(25) { t.Fatal("fail") } }\n`,
    );

    const report = await runMutdiff({
      cwd: repo,
      maxMutants: 10,
      concurrency: 2,
      format: "json",
      noCache: true,
    });

    expect(report.summary.runnerName).toContain("go test -c");
    expect(report.summary.runnerName).toContain("test (web)");
    expect(report.summary.tested).toBe(2);
    expect(report.summary.killed).toBe(1); // web/fmt.js killed!
    expect(report.summary.survived).toBe(1); // api/rule.go boundary survived!
  });
});
