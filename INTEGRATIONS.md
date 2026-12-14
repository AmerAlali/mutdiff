# AI Coding Agent & CI Integrations

`mutdiff` follows the open [**Agent Skills (`SKILL.md`)**](https://agentskills.io) standard and works across every major AI coding agent, editor, and CI system with zero vendor lock-in.

## One-Command Setup (`mutdiff init`)

Run inside any repository to launch the **interactive multi-select picker** (auto-detects and pre-selects the agents/CI already in your repo):

```bash
npx mutdiff init
```

Or pass one or more targets directly (non-interactive, safe for CI & AI agents):

```bash
npx mutdiff init claude agy      # Install multiple targets at once
npx mutdiff init claude          # Claude Code (.claude/skills/mutdiff/SKILL.md)
npx mutdiff init codex           # OpenAI Codex CLI (.agents/skills/mutdiff/SKILL.md + AGENTS.md)
npx mutdiff init agy             # Google Antigravity (.agents/skills/mutdiff/SKILL.md + AGENTS.md)
npx mutdiff init opencode        # OpenCode (.opencode/skills/mutdiff/SKILL.md + AGENTS.md)
npx mutdiff init cursor          # Cursor (.cursor/rules/mutdiff.mdc + .agents/skills/mutdiff/SKILL.md)
npx mutdiff init copilot         # GitHub Copilot (.github/copilot-instructions.md)
npx mutdiff init github-action   # GitHub Actions PR workflow (.github/workflows/mutdiff.yml)
npx mutdiff init all             # Universal setup (portable .agents/skills + Claude + GitHub Action)
```

---

## Agent-by-Agent Guide

### 1. Claude Code
```bash
npx mutdiff init claude
```
Installs `.claude/skills/mutdiff/SKILL.md` (and `references/cli-reference.md`). Invoke with `/mutdiff` or let Claude auto-activate it after writing tests.

**Optional automatic verification hook** (`.claude/settings.json`) — blocks Claude from stopping (exit code `2` + `{"decision":"block"}`) whenever changed lines have surviving mutants:
```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx --yes mutdiff --hook claude --max 15"
          }
        ]
      }
    ]
  }
}
```

### 2. Google Antigravity (AGY)
```bash
npx mutdiff init agy
```
Installs the portable skill into `.agents/skills/mutdiff/SKILL.md` (auto-discovered hierarchically with progressive disclosure) and appends a concise verification rule to `AGENTS.md`.

### 3. OpenAI Codex CLI
```bash
npx mutdiff init codex
```
Installs `.agents/skills/mutdiff/SKILL.md` and appends the verification loop to `AGENTS.md`. Codex automatically runs `npx mutdiff --agent` after editing logic or tests.

### 4. OpenCode
```bash
npx mutdiff init opencode
```
Installs `.opencode/skills/mutdiff/SKILL.md` and updates `AGENTS.md`.

### 5. Cursor
```bash
npx mutdiff init cursor
```
Installs `.cursor/rules/mutdiff.mdc` (scoped agent rule) and `.agents/skills/mutdiff/SKILL.md`.

### 6. GitHub Copilot
```bash
npx mutdiff init copilot
```
Appends the `mutdiff --agent` verification instructions to `.github/copilot-instructions.md`.

### 7. Windsurf, Cline, Roo Code, Amp & Other `AGENTS.md` Agents
```bash
npx mutdiff init agents
```
Installs `.agents/skills/mutdiff/SKILL.md` + `AGENTS.md`, supported natively by all `agentskills.io`-compatible harnesses.

---

## CI / GitHub Actions

Add a 1-line composite action to any Pull Request workflow (remember `fetch-depth: 0` so `origin/<base>` is available):

```yaml
name: Mutation Check

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  mutdiff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: AmerAlali/mutdiff/action@main
        with:
          min-score: "80"
```

## Local Git Pre-Push Hook (Lefthook / Husky)

**Lefthook (`lefthook.yml`):**
```yaml
pre-push:
  commands:
    mutdiff:
      run: npx mutdiff --base origin/main --min-score 75
```

**Husky (`.husky/pre-push`):**
```sh
npx mutdiff --base origin/main --min-score 75
```
