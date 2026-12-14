# mutdiff CLI & Runner Reference

## Common Commands

```bash
# Uncommitted diff vs HEAD
npx mutdiff --agent

# Staged changes only
npx mutdiff --staged --agent

# Pull request diff against base branch
npx mutdiff --base origin/main --agent

# Specific commit
npx mutdiff --commit <sha> --agent

# Explicit file(s)
npx mutdiff --files src/auth.ts,src/billing.ts --agent

# Preview candidate mutants without executing tests
npx mutdiff --dry-run

# Enforce minimum score in CI (exits 1 if score < 80)
npx mutdiff --base origin/main --min-score 80 --markdown
```

## Key Flags

| Flag | Default | Purpose |
|---|---|---|
| `--base <ref>` | — | Diff against branch/tag (e.g. `origin/main`). Requires full history in CI (`fetch-depth: 0`). |
| `--commit <sha>` | — | Diff `<sha>~1..<sha>`. |
| `--staged` | `false` | Inspect staged changes only (`git diff --cached`). |
| `--files <a,b>` | — | Mutate all executable lines in explicit file(s). |
| `--filter <substr>` | — | Restrict diff files to paths containing `<substr>`. |
| `--test-cmd <cmd>` | auto | Override test runner command. |
| `--test-cwd <dir>` | auto | Working directory for `--test-cmd`. |
| `--max <n>` | `25` | Cap mutants tested (prioritized `CRITICAL` → `HIGH` → `MEDIUM`). |
| `--concurrency <n>` | `min(CPUs, 6)` | Parallel worker count under Mutant Schemata. |
| `--min-score <0-100>` | — | Exit non-zero if score is below threshold. |
| `--no-cache` | `false` | Ignore `.mutdiff/cache.json`. |
| `--no-schemata` | `false` | Force isolated single-mutant execution. |

## Supported Languages & Auto-Detected Runners

- **TypeScript / TSX / JavaScript / JSX:** Vitest (`related`), Jest (`--findRelatedTests`), Bun (`bun test`), `package.json` `scripts.test`
- **Python:** `.venv/bin/pytest`, `pytest -x -q`, `python3 -m unittest`
- **Go:** Compile-once `go test -c` + `-test.failfast` + targeted sibling `*_test.go` `-test.run`
- **Rust:** Compile-once `cargo test --no-run --message-format=json` binary execution
- **Java / Kotlin:** Gradle (`./gradlew test`), Maven (`mvn test`)
- **Ruby:** RSpec (`bundle exec rspec`), Minitest (`test/**/*_test.rb` & `test/**/test_*.rb`)
- **PHP:** PHPUnit (`vendor/bin/phpunit --stop-on-failure`)
- **C#:** `dotnet test`
- **Swift:** `swift test`
- **C / C++:** Isolated mode via `--test-cmd`

## Troubleshooting

- **Baseline test suite failed:** Fix failing tests before running `mutdiff`.
- **Schemata incompatible with strict typechecker / size-limit:** `mutdiff` automatically falls back to isolated mode, or pass `--no-schemata`.
- **Weakened test-only PRs:** If a diff only modifies test files, `mutdiff` automatically reverse-resolves imported source files and mutates them to verify assertions.
