# AGENTS.md — Engineering Guide for `mutdiff`

`mutdiff` is a zero-config, diff-only mutation testing CLI powered by `web-tree-sitter` WASM across 12 programming languages (including JSX/TSX).

## Verification Commands (Run Before Finishing Any Change)

```bash
npm run typecheck      # Strict TypeScript check (tsc --noEmit)
npm run build          # ESM CLI + library bundle (tsup)
npm test               # Full Vitest unit, security, AST & multi-language E2E suite
npm run prepublishOnly # Runs typecheck + build + test
```

## Architecture Boundaries

- `src/diff/` — Unified git diff parsing (`git-diff.ts`) and changed-test reverse source resolution (`test-resolver.ts`).
- `src/ast/` — Cached WASM parser (`parser.ts`) and severity-ranked AST mutant extraction (`mutators.ts`).
- `src/languages/` — Declarative 12-language specs (`registry.ts`) and compile-once Mutant Schemata emitter (`schemata.ts`).
- `src/runners/` — Zero-config auto-detection for JS/TS, Go, Python, Rust, JVM, Ruby, PHP, C#, Swift (`detect.ts`).
- `src/engine/` — Orchestration (`runner.ts`), atomic Buffer+disk backups (`backup.ts`), workspace-hashed verdict cache (`cache.ts`), and detached process-tree execution (`exec.ts`).
- `src/reporters/` — Terminal, token-lean `--agent` JSON, full JSON, and PR Markdown formatters.
- `src/commands/init.ts` — Multi-agent skill, rule, and CI workflow installer.
- `skills/mutdiff/` — Portable `agentskills.io` skill (`SKILL.md` + `references/cli-reference.md`).

## Non-Negotiable Engineering Invariants

1. **Zero Source Corruption:** Every mutation write MUST go through `AtomicBackupManager` (`Buffer` snapshot + temp disk copy + `SIGINT`/`SIGTERM`/`SIGHUP`/`exit` restore). Never write mutated source files directly with `fs.writeFileSync`.
2. **Zero Command Injection:** Never execute auto-detected binaries or user-controlled git refs via `shell: true` string interpolation. Use `ExecSpec.chain` (`shell: false`), reject git refs starting with `-`, and pass `${{ ... }}` via `env:` in all GitHub Actions YAML.
3. **Zero Orphaned Processes:** All child test commands run via `runCommandAsync` (`detached: true` on POSIX, process-group `SIGKILL` / Windows `taskkill /T /F` on timeout).
4. **Zero Syntax-Breaking Schemata:** Any new language or mutator MUST pass Tree-sitter zero-ERROR round-trip verification (`reparsed.rootNode.hasError === false`) in `test/ast-mutators.test.ts`.
5. **No Silent CI False Passes:** Invalid `--base`/`--commit` refs or invalid numeric CLI flags (`NaN`, `80%`, `0`) MUST throw a clear error and exit non-zero.
6. **Clean Cache Invalidation:** Verdict cache keys MUST include workspace state (`HEAD` + dirty/untracked files outside `.mutdiff/`) and auto-write `.mutdiff/.gitignore` so `git status` stays clean.
7. **Keep WASM Zero-Native-Compile:** Do not introduce native C++/N-API dependencies; `npx mutdiff` must run on Node 20+ with zero compilation.
