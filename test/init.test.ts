import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runInitCommand, runInitCommands, VALID_INIT_TARGETS } from "../src/commands/init.js";
import { detectPresentIntegrations } from "../src/commands/init-prompt.js";
import { parseArgs } from "../src/cli.js";

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "mutdiff-init-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("mutdiff init across all AI coding agents & CI", () => {
  it("installs valid SKILL.md + references for claude, codex, agy, opencode, cursor, copilot, agents, github-action, and all", () => {
    for (const target of VALID_INIT_TARGETS) {
      const dir = makeTempDir();
      const created = runInitCommand(dir, target);
      expect(created.length).toBeGreaterThan(0);

      for (const rel of created) {
        const cleanRel = rel.replace(/ \(appended\)$/, "");
        const full = path.join(dir, cleanRel);
        expect(fs.existsSync(full)).toBe(true);
        const content = fs.readFileSync(full, "utf8");
        expect(content).toContain("mutdiff");
      }
    }
  });

  it("installs portable agentskills.io SKILL.md with YAML frontmatter for Antigravity (agy) and Codex", () => {
    const dir = makeTempDir();
    runInitCommand(dir, "agy");

    const skillPath = path.join(dir, ".agents/skills/mutdiff/SKILL.md");
    const refPath = path.join(dir, ".agents/skills/mutdiff/references/cli-reference.md");
    const agentsPath = path.join(dir, "AGENTS.md");

    expect(fs.existsSync(skillPath)).toBe(true);
    expect(fs.existsSync(refPath)).toBe(true);
    expect(fs.existsSync(agentsPath)).toBe(true);

    const skill = fs.readFileSync(skillPath, "utf8");
    expect(skill.startsWith("---\nname: mutdiff\n")).toBe(true);
    expect(skill).toContain("npx --yes mutdiff --agent");
  });

  it("is idempotent when appending to existing AGENTS.md", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "# Existing Project Rules\n");
    const first = runInitCommand(dir, "codex");
    expect(first).toContain("AGENTS.md (appended)");

    const second = runInitCommand(dir, "codex");
    expect(second).not.toContain("AGENTS.md (appended)");
    const content = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    expect(content).toContain("# Existing Project Rules");
  });

  it("auto-detects existing agent folders for interactive pre-selection and supports multiple explicit targets", () => {
    const dir = makeTempDir();
    fs.mkdirSync(path.join(dir, ".claude"));
    fs.mkdirSync(path.join(dir, ".agents"));
    fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });

    const detected = detectPresentIntegrations(dir);
    expect(detected.find((d) => d.target === "claude")?.detected).toBe(true);
    expect(detected.find((d) => d.target === "agy")?.detected).toBe(true);
    expect(detected.find((d) => d.target === "github-action")?.detected).toBe(true);
    expect(detected.find((d) => d.target === "cursor")?.detected).toBe(false);

    const parsed = parseArgs(["init", "claude", "agy", "github-action"]);
    expect(parsed.initTargets).toEqual(["claude", "agy", "github-action"]);

    const created = runInitCommands(dir, parsed.initTargets);
    expect(created).toContain(".claude/skills/mutdiff/SKILL.md");
    expect(created).toContain(".agents/skills/mutdiff/SKILL.md");
    expect(created).toContain(".github/workflows/mutdiff.yml");
  });
});
