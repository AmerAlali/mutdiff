---
name: mutdiff
description: >-
  Verifies test assertion strength on changed code using diff-only mutation testing via mutdiff.
  Use after implementing features, fixing bugs, writing or refactoring unit tests, or before opening a pull request
  to detect weak assertions, over-mocked tests, and AI test theater across TypeScript, JavaScript, Python, Go,
  Rust, Java, Kotlin, PHP, Ruby, C#, C++, and Swift.
---

# mutdiff — Diff-Only Mutation Testing Verification

Run `mutdiff` to inject high-signal bugs (`guard-bypass`, boundary shifts, logic/equality inversions, negation drops, boolean return flips) strictly into `git diff` lines and prove that tests fail when logic breaks.

## Verification Loop (Follow In Order)

### 1. Run `mutdiff` in Agent Mode
Execute the deterministic CLI in the repository root:

```bash
# Uncommitted working-tree changes
npx --yes mutdiff --agent

# Full branch diff before opening a PR
npx --yes mutdiff --agent --base origin/main
```

If the repository uses a non-standard test command that cannot be auto-detected, pass `--test-cmd "<command>"`.

### 2. Interpret the JSON Output
- `"status": "PASS"` (`survived === 0`): Every high-signal mutant was killed. Verification is complete.
- `"status": "NO_MUTANTS"` (`tested === 0`): No executable mutations in the selected diff. If changes are already committed, re-run with `--base origin/main`, `--commit HEAD`, or `--files <path>`.
- `"status": "WEAK_TESTS_DETECTED"`: Inspect `surviving_mutants`, ordered by severity (`CRITICAL` → `HIGH` → `MEDIUM`). Each entry includes `code_context` (±2 lines), `enclosing_fn`, `mutated_line`, and `suppression_syntax`.

Each surviving mutant proves a real mutation to changed code still passed the test suite.

### 3. Kill Surviving Mutants With Real Assertions
Prioritize `CRITICAL` (`guard-bypass`) and `HIGH` (`cond-true`, `boundary`, `equality`, `logic`, `nullish`, `ternary`, `negation`) survivors:

1. Read `code_context` and `mutated_line` directly from the JSON output (no extra file reads needed unless you need surrounding helpers).
2. Add a targeted test case or assertion in the corresponding test file that directly exercises the mutated branch with realistic inputs.
   - **Do NOT** mock out the function under test.
   - **Do NOT** weaken existing assertions or add trivial checks (`expect(result).toBeDefined()`) that still pass under the mutation.
   - **Do NOT** abuse `mutdiff-ignore` to hide weak tests — `ignored_lines_in_diff` is surfaced in terminal output and PR reviews.
   - For `boundary` survivors (`>=` → `>`), test the exact boundary value (e.g. `amount === 0` or `age === 18`).
   - For `guard-bypass` / `cond-true` survivors, assert both the allowed and rejected paths explicitly.
3. **Equivalent mutants only:** If a surviving mutant is mathematically equivalent or unreachable (cannot change observable behavior under any valid input), annotate that line using `suppression_syntax` with a concrete justification.

### 4. Re-Verify Until Clean
Run the exact `reverify_cmd` returned in the JSON output (previously killed mutants reuse `.mutdiff/cache.json` and skip automatically). Stop when `"status": "PASS"`.

## Additional Reference
For full CLI flags, CI gates, language/runner matrices, and troubleshooting, read [references/cli-reference.md](references/cli-reference.md).
