# Contributing to `mutdiff`

Thanks for helping make mutation testing fast, polyglot, and actually usable!

## Local Setup

```bash
git clone https://github.com/AmerAlali/mutdiff.git
cd mutdiff
npm install
npm test
npm run build
```

## Architecture Overview

Every core subsystem is isolated behind small, focused modules:

- `src/languages/registry.ts` — Declarative `LanguageSpec` entries for each Tree-sitter WASM language.
- `src/ast/mutators.ts` — Severity-ranked AST mutation operators (`guard-bypass`, `cond-false`, `boundary`, `equality`, `logic`, `negation`, `return-bool`).
- `src/languages/schemata.ts` — Compile-once Mutant Schemata emitter and single-mutant fallback.
- `src/runners/detect.ts` — Zero-config test runner auto-detection (Vitest, Jest, Bun, Node, Pytest, Go, Cargo, Gradle, Maven, RSpec, PHPUnit, dotnet).
- `src/diff/git-diff.ts` & `src/diff/test-resolver.ts` — Unified diff hunk parser and changed-test reverse source resolver.

## Add a New Language in 15 Minutes

1. Verify the grammar exists in `node_modules/tree-sitter-wasms/out/tree-sitter-<lang>.wasm` (Dart, Elixir, Zig, Scala, Solidity, Lua, OCaml, etc. are already bundled!).
2. Add the language ID to `SupportedLanguageId` in `src/types.ts`.
3. Add a `LanguageSpec` entry in `src/languages/registry.ts` specifying its AST node types and `wrapBooleanSchema`.
4. Add a test case to `test/ast-mutators.test.ts` and run `npm test`.

## Add a New Test Runner

1. Add a detection branch in `src/runners/detect.ts` returning a `PreparedTestRun` with fail-fast flags enabled (`--bail`, `-x`, `-failfast`, etc.).
2. Add a test verifying auto-detection and run `npm test`.

## Pull Request Checklist

- `npm run typecheck` passes with zero errors
- `npm run build` succeeds cleanly
- `npm test` passes (including unit + E2E suites)
