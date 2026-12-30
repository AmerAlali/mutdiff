import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import {
  generateCompletionScript,
  isValidCompletionShell,
  VALID_COMPLETION_SHELLS,
} from "../src/commands/completion.js";
import { VALID_INIT_TARGETS } from "../src/commands/init.js";

const EXPECTED_FLAGS = [
  "--cwd",
  "--base",
  "--commit",
  "--staged",
  "--files",
  "--filter",
  "--exclude",
  "--test-cmd",
  "--test-cwd",
  "--max",
  "--concurrency",
  "--min-score",
  "--dry-run",
  "--no-cache",
  "--no-schemata",
  "--agent",
  "--hook",
  "--json",
  "--markdown",
  "--sarif",
  "--junit",
  "--format",
  "--annotations",
  "--verbose",
  "--help",
  "--version",
];

const EXPECTED_FORMATS = ["terminal", "agent", "json", "markdown", "sarif", "junit"];

describe("shell completion generator (#21)", () => {
  it("parses valid completion subcommands and help flags", () => {
    for (const shell of VALID_COMPLETION_SHELLS) {
      const parsed = parseArgs(["completion", shell]);
      expect(parsed.subcommand).toBe("completion");
      expect(parsed.completionShell).toBe(shell);
    }

    expect(parseArgs(["completion", "--help"]).subcommand).toBe("help");
    expect(parseArgs(["completion", "-h"]).subcommand).toBe("help");
  });

  it("throws clear errors on missing, extra, or unsupported shell arguments", () => {
    expect(() => parseArgs(["completion"])).toThrow(/Missing shell argument for completion/);
    expect(() => parseArgs(["completion", "bash", "zsh"])).toThrow(
      /Too many arguments for completion/,
    );
    expect(() => parseArgs(["completion", "powershell"])).toThrow(
      /Unsupported shell "powershell".*bash, zsh, fish/,
    );
    expect(() => parseArgs(["completion", "BASH"])).toThrow(/Unsupported shell "BASH"/);
    expect(() => generateCompletionScript("")).toThrow(/Unsupported shell ""/);
    expect(() => generateCompletionScript("tcsh")).toThrow(/Unsupported shell "tcsh"/);

    expect(isValidCompletionShell("bash")).toBe(true);
    expect(isValidCompletionShell("zsh")).toBe(true);
    expect(isValidCompletionShell("fish")).toBe(true);
    expect(isValidCompletionShell("pwsh")).toBe(false);
  });

  it("generates a valid bash completion script with subcommands, targets, and flags", () => {
    const script = generateCompletionScript("bash");
    expect(script).toContain("_mutdiff_completions()");
    expect(script).toContain("complete -F _mutdiff_completions mutdiff");
    expect(script).toContain("compgen -W");
    expect(script).toContain("init languages completion");

    for (const target of VALID_INIT_TARGETS) {
      expect(script).toContain(target);
    }
    for (const flag of EXPECTED_FLAGS) {
      expect(script).toContain(flag);
    }
    for (const fmt of EXPECTED_FORMATS) {
      expect(script).toContain(fmt);
    }
    expect(script).toContain("claude");
  });

  it("generates a valid zsh completion script with #compdef, subcommands, and flags", () => {
    const script = generateCompletionScript("zsh");
    expect(script.startsWith("#compdef mutdiff\n")).toBe(true);
    expect(script).toContain("_mutdiff()");
    expect(script).toContain("_arguments -C");
    expect(script).toContain("compdef _mutdiff mutdiff");
    expect(script).toContain("'init:");
    expect(script).toContain("'languages:");
    expect(script).toContain("'completion:");

    for (const target of VALID_INIT_TARGETS) {
      expect(script).toContain(target);
    }
    for (const flag of EXPECTED_FLAGS) {
      expect(script).toContain(flag);
    }
    for (const fmt of EXPECTED_FORMATS) {
      expect(script).toContain(fmt);
    }
    expect(script).toContain("1:shell:(bash zsh fish)");
  });

  it("generates a valid fish completion script with subcommands, targets, and flags", () => {
    const script = generateCompletionScript("fish");
    expect(script).toContain("complete -c mutdiff -f");
    expect(script).toContain('__fish_use_subcommand" -a "init"');
    expect(script).toContain('__fish_use_subcommand" -a "languages"');
    expect(script).toContain('__fish_use_subcommand" -a "completion"');
    expect(script).toContain('__fish_seen_subcommand_from init"');
    expect(script).toContain('__fish_seen_subcommand_from completion');

    for (const target of VALID_INIT_TARGETS) {
      expect(script).toContain(`-a "${target}"`);
    }
    for (const shell of VALID_COMPLETION_SHELLS) {
      expect(script).toContain(`-a "${shell}"`);
    }
    for (const flag of EXPECTED_FLAGS) {
      expect(script).toContain(`-l ${flag.replace(/^--/, "")}`);
    }
    expect(script).toContain(`-a "${EXPECTED_FORMATS.join(" ")}"`);
    expect(script).toContain('-a "claude"');
  });
});
