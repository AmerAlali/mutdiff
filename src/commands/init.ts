import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VALID_INIT_TARGETS = [
  "claude",
  "codex",
  "agy",
  "opencode",
  "cursor",
  "copilot",
  "agents",
  "github-action",
  "all",
] as const;

export type InitTarget = (typeof VALID_INIT_TARGETS)[number];

function resolvePackageRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(dir, "skills", "mutdiff", "SKILL.md"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return process.cwd();
}

function loadSkillAsset(relPath: string): string {
  const pkgRoot = resolvePackageRoot();
  const full = path.join(pkgRoot, "skills", "mutdiff", relPath);
  return fs.readFileSync(full, "utf8");
}

const AGENTS_SNIPPET = `## Test Verification (mutdiff)

After implementing logic or writing/editing tests, run \`npx --yes mutdiff --agent\` to verify assertions catch real bugs on changed lines. Fix \`CRITICAL\` and \`HIGH\` surviving mutants with realistic, non-mocked assertions before finishing.
`;

const CURSOR_RULE_CONTENT = `---
description: Verify test assertions on changed code using diff-only mutation testing (mutdiff)
globs:
alwaysApply: false
---

# mutdiff Verification Rule

When finishing a feature, bug fix, or test update:
1. Run \`npx --yes mutdiff --agent\` in the project root.
2. Fix any \`CRITICAL\` or \`HIGH\` surviving mutants by adding real assertions (never mock out the function under test).
3. Re-run \`npx --yes mutdiff --agent\` until \`status\` is \`PASS\`.
`;

function generateGitHubWorkflow(repoRoot: string): string {
  const has = (rel: string) => fs.existsSync(path.join(repoRoot, rel));
  const setupSteps: string[] = [
    `      - uses: actions/setup-node@v4`,
    `        with:`,
    `          node-version: 22`,
  ];

  if (has("go.mod")) {
    setupSteps.push(
      ``,
      `      - uses: actions/setup-go@v5`,
      `        with:`,
      `          go-version-file: go.mod`,
    );
  }
  if (has("Cargo.toml")) {
    setupSteps.push(``, `      - uses: dtolnay/rust-toolchain@stable`);
  }
  if (has("pyproject.toml") || has("requirements.txt") || has("setup.py")) {
    setupSteps.push(
      ``,
      `      - uses: actions/setup-python@v5`,
      `        with:`,
      `          python-version: "3.12"`,
      ``,
      `      - name: Install Python test dependencies`,
      `        run: |`,
      `          python -m pip install --upgrade pip pytest`,
      `          if [ -f pyproject.toml ]; then pip install -e .; elif [ -f requirements.txt ]; then pip install -r requirements.txt; fi`,
    );
  }
  if (has("package.json")) {
    if (has("pnpm-lock.yaml")) {
      setupSteps.push(
        ``,
        `      - uses: pnpm/action-setup@v4`,
        `      - name: Install Node dependencies`,
        `        run: pnpm install --frozen-lockfile`,
      );
    } else if (has("yarn.lock")) {
      setupSteps.push(
        ``,
        `      - name: Install Node dependencies`,
        `        run: yarn install --frozen-lockfile`,
      );
    } else {
      setupSteps.push(
        ``,
        `      - name: Install Node dependencies`,
        `        run: npm ci`,
      );
    }
  }

  return `name: mutdiff — Diff Mutation Check

on:
  pull_request:
    types: [opened, synchronize, reopened]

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

${setupSteps.join("\n")}

      - name: Run mutdiff on PR diff
        id: mutdiff
        env:
          PR_BASE_REF: \${{ github.base_ref }}
        run: |
          npx --yes mutdiff --base "origin/$PR_BASE_REF" --markdown --annotations > mutdiff-report.md
          cat mutdiff-report.md >> "$GITHUB_STEP_SUMMARY"

      - name: Post PR comment
        if: always() && hashFiles('mutdiff-report.md') != ''
        continue-on-error: true
        uses: actions/github-script@v7
        with:
          script: |
            const fs = require('fs');
            const body = fs.readFileSync('mutdiff-report.md', 'utf8');
            const marker = '<!-- mutdiff-report -->';
            const comments = await github.rest.issues.listComments({
              owner: context.repo.owner,
              repo: context.repo.repo,
              issue_number: context.issue.number,
            });
            const existing = comments.data.find(c => c.body && c.body.includes(marker));
            if (existing) {
              await github.rest.issues.updateComment({
                owner: context.repo.owner,
                repo: context.repo.repo,
                comment_id: existing.id,
                body: marker + '\\n' + body,
              });
            } else {
              await github.rest.issues.createComment({
                owner: context.repo.owner,
                repo: context.repo.repo,
                issue_number: context.issue.number,
                body: marker + '\\n' + body,
              });
            }
`;
}

export function runInitCommands(repoRoot: string, targets: InitTarget[]): string[] {
  const allCreated = new Set<string>();
  for (const t of targets) {
    for (const f of runInitCommand(repoRoot, t)) {
      allCreated.add(f);
    }
  }
  return [...allCreated];
}

export function runInitCommand(repoRoot: string, target: InitTarget): string[] {
  const created: string[] = [];
  const skillMd = loadSkillAsset("SKILL.md");
  const cliRefMd = loadSkillAsset("references/cli-reference.md");

  const writeFileRel = (relPath: string, content: string) => {
    const abs = path.join(repoRoot, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
    created.push(relPath);
  };

  const installSkillDir = (baseRel: string) => {
    writeFileRel(`${baseRel}/SKILL.md`, skillMd);
    writeFileRel(`${baseRel}/references/cli-reference.md`, cliRefMd);
  };

  const appendMarkdownRule = (relPath: string, snippet: string) => {
    const abs = path.join(repoRoot, relPath);
    if (fs.existsSync(abs)) {
      const existing = fs.readFileSync(abs, "utf8");
      if (!existing.includes("mutdiff")) {
        fs.writeFileSync(abs, `${existing.trimEnd()}\n\n${snippet}`, "utf8");
        created.push(`${relPath} (appended)`);
      }
    } else {
      writeFileRel(relPath, snippet);
    }
  };

  if (target === "claude" || target === "all") {
    installSkillDir(".claude/skills/mutdiff");
  }

  if (
    target === "codex" ||
    target === "agy" ||
    target === "agents" ||
    target === "cursor" ||
    target === "all"
  ) {
    installSkillDir(".agents/skills/mutdiff");
  }

  if (target === "opencode") {
    installSkillDir(".opencode/skills/mutdiff");
  }

  if (target === "cursor") {
    writeFileRel(".cursor/rules/mutdiff.mdc", CURSOR_RULE_CONTENT);
  }

  if (target === "copilot") {
    appendMarkdownRule(".github/copilot-instructions.md", AGENTS_SNIPPET);
  }

  if (
    target === "codex" ||
    target === "agy" ||
    target === "opencode" ||
    target === "agents" ||
    target === "all"
  ) {
    appendMarkdownRule("AGENTS.md", AGENTS_SNIPPET);
  }

  if (target === "github-action" || target === "all") {
    writeFileRel(".github/workflows/mutdiff.yml", generateGitHubWorkflow(repoRoot));
  }

  return created;
}
