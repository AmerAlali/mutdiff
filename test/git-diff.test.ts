import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/diff/git-diff.js";
import { isTestFile } from "../src/diff/test-resolver.js";

describe("parseUnifiedDiff", () => {
  it("parses added and modified hunks across multiple files", () => {
    const sample = [
      "diff --git a/src/auth.ts b/src/auth.ts",
      "index 111..222 100644",
      "--- a/src/auth.ts",
      "+++ b/src/auth.ts",
      "@@ -10,0 +11,3 @@ export function check() {",
      "+  if (!user) return false;",
      "+  return user.age >= 18;",
      "+}",
      "@@ -40 +43 @@",
      "+  return true;",
      "diff --git a/src/deleted.ts b/src/deleted.ts",
      "--- a/src/deleted.ts",
      "+++ /dev/null",
      "@@ -1,5 +1,2 @@",
      "-old",
    ].join("\n");

    const parsed = parseUnifiedDiff(sample);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.file).toBe("src/auth.ts");
    expect([...parsed[0]!.lines]).toEqual([11, 12, 13, 43]);
  });

  it("records surrounding line on pure deletion hunks", () => {
    const sample = [
      "diff --git a/src/a.py b/src/a.py",
      "--- a/src/a.py",
      "+++ b/src/a.py",
      "@@ -20,2 +19,0 @@",
      "-removed",
    ].join("\n");

    const parsed = parseUnifiedDiff(sample);
    expect(parsed).toHaveLength(1);
    expect([...parsed[0]!.lines]).toEqual([19]);
  });
});

describe("isTestFile", () => {
  it("correctly classifies test vs source files across ecosystems", () => {
    expect(isTestFile("src/auth.test.ts")).toBe(true);
    expect(isTestFile("src/auth_test.ts")).toBe(true);
    expect(isTestFile("src/auth.spec.tsx")).toBe(true);
    expect(isTestFile("pkg/auth/verifier_test.go")).toBe(true);
    expect(isTestFile("tests/test_billing.py")).toBe(true);
    expect(isTestFile("spec/user_spec.rb")).toBe(true);
    expect(isTestFile("src/test/AuthTest.java")).toBe(true);
    expect(isTestFile("tests/OrderTest.php")).toBe(true);

    expect(isTestFile("src/auth.ts")).toBe(false);
    expect(isTestFile("pkg/auth/verifier.go")).toBe(false);
    expect(isTestFile("app/billing.py")).toBe(false);
    expect(isTestFile("lib/user.rb")).toBe(false);
  });
});
