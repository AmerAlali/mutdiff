# mutdiff

**Diff-only mutation testing in seconds across 12 languages — built to kill AI "test theater" for Claude Code, Codex, Antigravity (AGY), OpenCode, Cursor, Copilot, and CI.**

[![CI](https://img.shields.io/github/actions/workflow/status/AmerAlali/mutdiff/ci.yml?branch=main&label=CI)](https://github.com/AmerAlali/mutdiff/actions)
[![npm](https://img.shields.io/npm/v/mutdiff)](https://www.npmjs.com/package/mutdiff)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**100% local · Zero telemetry · Zero LLM API keys · Zero config · Atomic file restoration**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="mutdiff catching surviving CRITICAL auth guard and HIGH boundary mutants in 2.41s across TypeScript and Go with a closed AI agent loop">
</picture>

**Contents:** [Try It](#try-it-in-5-seconds) · [Benchmarks](#real-world-oss-benchmarks) · [How It Works](#how-it-works) · [AI Agents](#ai-coding-agent-integrations) · [Languages](#supported-languages) · [CI](#github-actions) · [CLI](#cli-reference)

---

## The Problem: "AI Test Theater"

AI coding agents write 15 passing unit tests in 30 seconds and push line coverage to 95%. Everything is green — until you delete an auth check or shift a `>=` boundary and **every single test still passes**.

Code coverage only proves a line was *executed*, not that an assertion checked its behavior. Traditional mutation testing (`Stryker`, `mutmut`, `pitest`, `gremlins`) proves test strength, but every existing tool is locked to **one language**, requires per-repo config, mutates noisy strings/logs, and takes **10–60 minutes** on full repositories.

**`mutdiff` fixes all of it:** it parses your `git diff` with `web-tree-sitter` WASM, injects only high-signal bugs (`guard-bypass`, boundaries, logic/equality inversions, negations) via compile-once **Mutant Schemata**, runs in parallel in **seconds**, and feeds exact surviving mutants straight back to your coding agent or PR.

---

## Try It in 5 Seconds

No install required. Runs on Node 20+ or Bun with zero native compilation:

```bash
# Test uncommitted working-tree changes vs HEAD
npx mutdiff

# Test your whole PR branch against main
npx mutdiff --base origin/main

# Output token-lean JSON to loop straight back into your AI coding agent
npx mutdiff --agent

# Install portable SKILL.md + rules (interactive picker, auto-detects your agents!)
npx mutdiff init

# Or non-interactive for scripts / CI / specific agent(s)
npx mutdiff init claude agy github-action
```

---

## Real-World OSS Benchmarks

Reproducible zero-config runs against real open-source repositories (Apple Silicon, Node 22, `--no-cache`, zero config files added, `git status` 100% clean afterward):

| Repository | Language | Auto-Detected Runner | Target | Mutants | Time | Score | Notable Finding |
|---|---|---|---|---:|---:|---:|---|
| [`go-chi/chi`](https://github.com/go-chi/chi) | Go | `go test -c` (compile-once, targeted) | `7a71d40` (`middleware/compress.go`) | 17 | **0.89s** | 100% | 10–43ms per mutant |
| [`go-chi/chi`](https://github.com/go-chi/chi) | Go | `go test -c` (compile-once, targeted) | `a13852e` (`middleware/route_headers.go`) | 3 | **0.69s** | 100% | Sub-second PR check |
| [`dtolnay/semver`](https://github.com/dtolnay/semver) | Rust | `cargo test` (compile-once, 5 bins) | `src/eval.rs` (`--max 12`) | 12 | **2.08s** | 92% | Caught surviving `ver.patch != patch` at `src/eval.rs:105` |
| [`unjs/ufo`](https://github.com/unjs/ufo) | TypeScript | `vitest (related)` | `eb29945` (`src/utils.ts`) | 2 | **2.28s** | 100% | Prefix-match regression check |
| [`unjs/ufo`](https://github.com/unjs/ufo) | TypeScript | `vitest (related)` | `src/parse.ts` (`--max 12`) | 12 | **3.60s** | 92% | Caught surviving `!protocol` at `src/parse.ts:93` |
| [`ai/nanoid`](https://github.com/ai/nanoid) | JavaScript | `pnpm test` (auto-isolated) | `index.js` (`--max 10`) | 10 | **8.63s** | 100% | Automatic schemata → isolated fallback |
| [`pallets/click`](https://github.com/pallets/click) | Python | `pytest (.venv)` | `0ba0f95` (`src/click/core.py`) | 24 | **13.85s** | 100% | Full pytest suite across 24 mutants |
| [`apple/swift-log`](https://github.com/apple/swift-log) | Swift | `swift test` | `Sources/Logging/Logger.swift` | 6 | **20.80s** | 100% | Zero-config SwiftPM execution |

<details>
<summary>Reproducible benchmark commands</summary>

```bash
npx mutdiff --cwd ./chi --commit 7a71d40 --no-cache
npx mutdiff --cwd ./chi --commit a13852e --no-cache
npx mutdiff --cwd ./semver --files src/eval.rs --max 12 --no-cache
npx mutdiff --cwd ./ufo --commit eb29945 --no-cache
npx mutdiff --cwd ./ufo --files src/parse.ts --max 12 --no-cache
npx mutdiff --cwd ./nanoid --files index.js --max 10 --no-cache
npx mutdiff --cwd ./click --commit 0ba0f95 --no-cache
npx mutdiff --cwd ./swift-log --files Sources/Logging/Logger.swift --max 6 --no-cache
```

</details>

---

## How It Works

1. **Diff-Scoped AST Parsing:** Reads only added/modified lines in `git diff`. If a PR *only* modifies test files (e.g. an agent weakened assertions), `mutdiff` automatically reverse-resolves the imported source files and mutates *them*.
2. **High-Signal Only (No Alert Fatigue):** Skips comments, imports, type definitions, logging calls (`console.*`, `fmt.Print*`, `print`, `println!`), loop-counter traps, and Rust `#[cfg(test)]` blocks. Runs `guard-bypass`, `cond-false`, `cond-true`, `boundary`, `equality`, `logic`, `nullish` (`??`), `ternary`, numeric `+`/`-`, `negation`, and `return-bool` operators — ranked `CRITICAL` → `HIGH` → `MEDIUM`.
3. **Multi-Wave Compile-Once Mutant Schemata:** Partitions overlapping mutants (like an outer `if (amount >= 0)` guard and its inner `>=` → `>` boundary) into minimal non-overlapping waves so **zero inner mutants are dropped**, compiling Go (`go test -c`) and Rust (`cargo test --no-run`) binaries once per wave and running mutants in parallel with detached process-group timeouts.
4. **Atomic Safety, Concurrency & Anti-Cheat Cache:** Original files are snapshotted as raw `Buffer`s in RAM + OS temp disk and restored on completion, `SIGINT`, `SIGTERM`, `SIGHUP`, or exit. Killed verdicts are cached in `.mutdiff/cache.json` (with auto-created `.mutdiff/.gitignore`) keyed by full workspace state, and any `mutdiff-ignore` suppressions on changed lines are surfaced in CLI & PR reports so agents cannot quietly bypass verification.

> **Using existing single-language tools?** Tools like [`cargo-mutants --in-diff`](https://github.com/sourcefrog/cargo-mutants) (Rust) and [`Stryker --since`](https://stryker-mutator.io/) (JS/TS/C#) are great if you live in one ecosystem and want exhaustive whole-project mutation suites. **`mutdiff`** is built for teams & AI agents that want **one zero-config CLI across 12 languages (including JSX/TSX)**, polyglot monorepo grouping, weakened-test reverse detection, GitHub inline diff annotations, and a closed-loop `--agent` / `--hook claude` workflow.

> **Note on stateful integration tests:** Parallel workers (`-j`) assume isolated unit tests. If your test suite shares a live database, fixed port, or shared temp file, pass `--concurrency 1` (`-j 1`).

---

## AI Coding Agent Integrations

`mutdiff` ships a portable [**Agent Skills (`SKILL.md`)**](skills/mutdiff/SKILL.md) bundle following the `agentskills.io` progressive-disclosure standard.

```bash
npx mutdiff init claude          # Claude Code (.claude/skills/mutdiff/SKILL.md)
npx mutdiff init codex           # OpenAI Codex CLI (.agents/skills/mutdiff/SKILL.md + AGENTS.md)
npx mutdiff init agy             # Google Antigravity (.agents/skills/mutdiff/SKILL.md + AGENTS.md)
npx mutdiff init opencode        # OpenCode (.opencode/skills/mutdiff/SKILL.md + AGENTS.md)
npx mutdiff init cursor          # Cursor (.cursor/rules/mutdiff.mdc + .agents/skills/mutdiff/SKILL.md)
npx mutdiff init copilot         # GitHub Copilot (.github/copilot-instructions.md)
npx mutdiff init all             # Universal bundle + GitHub Action workflow
```

See [**INTEGRATIONS.md**](INTEGRATIONS.md) for Claude Code Stop hooks, Antigravity/Codex/OpenCode/Cursor/Copilot configs, and Lefthook/Husky pre-push setup.

---

## Supported Languages

| Language | Extensions | Mutant Schemata | Auto-Detected Test Runners |
|---|---|---|---|
| **TypeScript / TSX** | `.ts`, `.tsx`, `.mts`, `.cts` | Except on Deno | Vitest (`related`), Jest (`--findRelatedTests`), Deno, Bun, `package.json` |
| **JavaScript / JSX** | `.js`, `.jsx`, `.mjs`, `.cjs` | Except on Deno | Vitest, Jest, Deno, Bun, `node --test` |
| **Go** | `.go` | Yes | Compile-once `go test -c` + targeted sibling `*_test.go` `-test.run` |
| **Rust** | `.rs` | Yes | Compile-once `cargo test --no-run` direct binary chain |
| **Python** | `.py` | Yes | `.venv/bin/pytest`, `pytest -x -q`, `python3 -m unittest` |
| **Ruby** | `.rb` | Yes | RSpec (`--fail-fast`), Minitest (`*_test.rb` & `test_*.rb`) |
| **Java / Kotlin** | `.java`, `.kt`, `.kts` | Yes | Gradle (`./gradlew test`), Maven (`mvn test`) |
| **PHP** | `.php` | Yes | PHPUnit (`vendor/bin/phpunit --stop-on-failure`) |
| **C#** | `.cs` | Yes | `dotnet test` |
| **Swift** | `.swift` | Isolated | `swift test` |
| **C / C++** | `.c`, `.cpp`, `.cc`, `.h`, `.hpp` | Isolated | `--test-cmd` |

---

## GitHub Actions

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0

- uses: actions/setup-node@v4
  with:
    node-version: 22

# Install your project's own runtime & test dependencies first (e.g. npm ci / go / pytest)
- run: npm ci

- uses: AmerAlali/mutdiff/action@v0.1.0
  with:
    min-score: "80"
```

---

## Suppressing Equivalent Mutants

If a specific line produces a genuine mathematically equivalent mutant, add an inline suppression comment:

```ts
if (exp <= 0) return minor; // mutdiff-ignore: 10**0 === 1
```

```python
# mutdiff-ignore-next-line: equivalent identity guard
if exp <= 0:
    return minor
```

---

## CLI Reference

```text
DIFF SCOPE (default: working-tree changes vs HEAD)
  --cwd <dir>          Repository/working directory (default: current directory)
  --base <ref>         Diff against a git branch/ref (e.g. origin/main)
  --commit <sha>       Diff a specific commit (<sha>~1..<sha>)
  --staged             Only inspect staged changes (git diff --cached)
  --files <a,b>        Mutate explicit file path(s) instead of git diff
  --filter <substr>    Restrict diff files to paths matching substring

EXECUTION
  --test-cmd <cmd>     Custom test command (auto-detected by default)
  --test-cwd <dir>     Working directory for the test command
  --max <n>            Max mutants to test, prioritized by severity (default: 25)
  --concurrency <n>    Parallel worker count (default: min(CPUs, 6))
  --min-score <pct>    Exit non-zero if mutation score < pct (0–100, CI gate)
  --dry-run            List candidate mutants without running tests
  --no-cache           Ignore .mutdiff/cache.json
  --no-schemata        Run each mutant isolated instead of compile-once schemata

OUTPUT
  --agent              Token-lean JSON prompt for AI coding agents
  --json               Full machine-readable JSON report
  --markdown           GitHub Pull Request markdown summary
  -v, --verbose        Show killed mutants and per-mutant timings
```

---

## Contributing

Adding a new language (Dart, Elixir, Zig, Solidity, Scala, Lua — WASMs already bundled!), test runner, or mutator takes ~40 lines of TypeScript. See [**CONTRIBUTING.md**](CONTRIBUTING.md) and [**AGENTS.md**](AGENTS.md).

## License

MIT © [Amer Alali](https://github.com/AmerAlali)
