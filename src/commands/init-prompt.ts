import fs from "node:fs";
import path from "node:path";
import type { InitTarget } from "./init.js";

export interface SelectableInitOption {
  target: Exclude<InitTarget, "all" | "agents">;
  label: string;
  hint: string;
  detected: boolean;
}

/**
 * Inspect the repository to smartly pre-select whichever AI coding agents / CI are already present.
 */
export function detectPresentIntegrations(repoRoot: string): SelectableInitOption[] {
  const exists = (rel: string) => fs.existsSync(path.join(repoRoot, rel));

  return [
    {
      target: "claude",
      label: "Claude Code",
      hint: ".claude/skills/mutdiff/SKILL.md",
      detected: exists(".claude") || exists("CLAUDE.md"),
    },
    {
      target: "agy",
      label: "Antigravity (AGY)",
      hint: ".agents/skills/mutdiff/SKILL.md + AGENTS.md",
      detected: exists(".agents") || exists(".agent") || exists("GEMINI.md"),
    },
    {
      target: "codex",
      label: "OpenAI Codex CLI",
      hint: ".agents/skills/mutdiff/SKILL.md + AGENTS.md",
      detected: exists(".codex") || exists("AGENTS.md"),
    },
    {
      target: "opencode",
      label: "OpenCode",
      hint: ".opencode/skills/mutdiff/SKILL.md + AGENTS.md",
      detected: exists(".opencode") || exists("opencode.json"),
    },
    {
      target: "cursor",
      label: "Cursor",
      hint: ".cursor/rules/mutdiff.mdc + .agents/skills/mutdiff",
      detected: exists(".cursor") || exists(".cursorrules"),
    },
    {
      target: "copilot",
      label: "GitHub Copilot",
      hint: ".github/copilot-instructions.md",
      detected: exists(".github/copilot-instructions.md"),
    },
    {
      target: "github-action",
      label: "GitHub Actions PR Check",
      hint: ".github/workflows/mutdiff.yml",
      detected: exists(".github/workflows") || exists(".github"),
    },
  ];
}

/**
 * Zero-dependency interactive multi-select TUI for `mutdiff init`.
 * Controls: ↑/↓ (or j/k) move, Space toggle, a toggle all, Enter confirm, q/Ctrl+C cancel.
 */
export async function promptInitTargets(repoRoot: string): Promise<InitTarget[] | null> {
  const options = detectPresentIntegrations(repoRoot);
  const selected = new Set<number>();

  // Pre-select auto-detected integrations; if none detected, default to Claude Code + Antigravity/Codex
  options.forEach((opt, idx) => {
    if (opt.detected) selected.add(idx);
  });
  if (selected.size === 0) {
    selected.add(0); // Claude Code
    selected.add(1); // Antigravity (AGY)
  }

  let cursor = 0;
  let renderedLines = 0;

  const render = () => {
    if (renderedLines > 0) {
      process.stdout.write(`\x1b[${renderedLines}A\x1b[J`);
    }
    const lines: string[] = [
      "\x1b[1mmutdiff init\x1b[0m \x1b[2m— select integrations (↑/↓ move, Space toggle, a all, Enter confirm)\x1b[0m",
      "",
    ];
    for (let i = 0; i < options.length; i++) {
      const opt = options[i]!;
      const active = i === cursor;
      const checked = selected.has(i);
      const pointer = active ? "\x1b[36m❯\x1b[0m" : " ";
      const box = checked ? "\x1b[32m◉\x1b[0m" : "\x1b[2m◯\x1b[0m";
      const label = active ? `\x1b[1m${opt.label}\x1b[0m` : opt.label;
      const badge = opt.detected ? " \x1b[32m(detected)\x1b[0m" : "";
      const hint = `\x1b[2m${opt.hint}\x1b[0m`;
      lines.push(`  ${pointer} ${box} ${label}${badge}  ${hint}`);
    }
    lines.push("");
    lines.push(
      `  \x1b[2mSelected: ${selected.size} · Press Enter to install, q to cancel\x1b[0m`,
    );

    process.stdout.write(`${lines.join("\n")}\n`);
    renderedLines = lines.length;
  };

  return new Promise((resolve) => {
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();

    // Hide cursor for crisp TUI rendering
    process.stdout.write("\x1b[?25l");
    render();

    const cleanup = () => {
      process.stdout.write("\x1b[?25h");
      stdin.off("data", onData);
      if (stdin.isTTY) stdin.setRawMode(wasRaw);
      stdin.pause();
    };

    const onData = (buf: Buffer) => {
      const key = buf.toString("utf8");

      // Ctrl+C or Esc or q -> cancel cleanly
      if (key === "\x03" || key === "q" || key === "\x1b") {
        cleanup();
        resolve(null);
        return;
      }

      // Enter -> confirm
      if (key === "\r" || key === "\n") {
        cleanup();
        const chosen = [...selected]
          .sort((a, b) => a - b)
          .map((idx) => options[idx]!.target);
        resolve(chosen);
        return;
      }

      // Up arrow or k
      if (key === "\x1b[A" || key === "k") {
        cursor = (cursor - 1 + options.length) % options.length;
        render();
        return;
      }

      // Down arrow or j
      if (key === "\x1b[B" || key === "j") {
        cursor = (cursor + 1) % options.length;
        render();
        return;
      }

      // Space -> toggle item
      if (key === " ") {
        if (selected.has(cursor)) selected.delete(cursor);
        else selected.add(cursor);
        render();
        return;
      }

      // 'a' -> toggle all
      if (key === "a" || key === "A") {
        if (selected.size === options.length) selected.clear();
        else options.forEach((_, idx) => selected.add(idx));
        render();
      }
    };

    stdin.on("data", onData);
  });
}
