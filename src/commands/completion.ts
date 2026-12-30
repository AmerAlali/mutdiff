import { VALID_INIT_TARGETS } from "./init.js";

export const VALID_COMPLETION_SHELLS = ["bash", "zsh", "fish"] as const;
export type CompletionShell = (typeof VALID_COMPLETION_SHELLS)[number];

interface SubcommandMeta {
  name: string;
  description: string;
}

interface FlagMeta {
  long: string;
  short?: string;
  aliases?: readonly string[];
  description: string;
  valueType?: "none" | "string" | "dir" | "file" | "choices";
  choices?: readonly string[];
  repeatable?: boolean;
}

const SUBCOMMANDS: readonly SubcommandMeta[] = [
  { name: "init", description: "Install AI agent skills, rules, and CI workflow integrations" },
  { name: "languages", description: "List supported Tree-sitter WASM languages" },
  { name: "completion", description: "Generate shell autocomplete script (bash, zsh, fish)" },
];

const FORMAT_VALUES = ["terminal", "agent", "json", "markdown", "sarif", "junit"] as const;
const HOOK_VALUES = ["claude"] as const;

const FLAGS: readonly FlagMeta[] = [
  { long: "--cwd", description: "Repository/working directory", valueType: "dir" },
  { long: "--base", aliases: ["--since"], description: "Diff against a git branch or ref", valueType: "string" },
  { long: "--commit", description: "Diff a specific commit", valueType: "string" },
  { long: "--staged", aliases: ["--cached"], description: "Only inspect staged changes", valueType: "none" },
  { long: "--files", description: "Mutate explicit file paths (comma-separated)", valueType: "file" },
  { long: "--filter", aliases: ["--prefix"], description: "Restrict diff files to paths matching substring", valueType: "string" },
  { long: "--exclude", description: "Exclude files matching glob pattern", valueType: "string", repeatable: true },
  { long: "--test-cmd", description: "Custom test command", valueType: "string" },
  { long: "--test-cwd", description: "Working directory for the test command", valueType: "dir" },
  { long: "--max", aliases: ["--max-mutants"], description: "Max mutants to test", valueType: "string" },
  { long: "--concurrency", short: "-j", description: "Parallel worker count", valueType: "string" },
  { long: "--min-score", description: "Exit non-zero if mutation score is below pct (0-100)", valueType: "string" },
  { long: "--dry-run", description: "List candidate mutants without running tests", valueType: "none" },
  { long: "--no-cache", description: "Ignore .mutdiff/cache.json", valueType: "none" },
  { long: "--no-schemata", description: "Run each mutant isolated instead of compile-once schemata", valueType: "none" },
  { long: "--agent", description: "Token-lean JSON prompt for AI coding agents", valueType: "none" },
  { long: "--hook", description: "Native agent Stop hook output", valueType: "choices", choices: HOOK_VALUES },
  { long: "--json", description: "Full machine-readable JSON report", valueType: "none" },
  { long: "--markdown", aliases: ["--md"], description: "GitHub Pull Request markdown summary", valueType: "none" },
  { long: "--sarif", description: "SARIF 2.1.0 JSON for GitHub Code Scanning", valueType: "none" },
  { long: "--junit", description: "JUnit XML report for CI test reporters", valueType: "none" },
  { long: "--format", description: "Output format", valueType: "choices", choices: FORMAT_VALUES },
  { long: "--annotations", description: "Emit GitHub Actions inline PR diff annotations", valueType: "none" },
  { long: "--verbose", short: "-v", description: "Show killed mutants and per-mutant timings", valueType: "none" },
  { long: "--help", short: "-h", description: "Show help message", valueType: "none" },
  { long: "--version", short: "-V", description: "Show version", valueType: "none" },
];

export function isValidCompletionShell(shell: string): shell is CompletionShell {
  return (VALID_COMPLETION_SHELLS as readonly string[]).includes(shell);
}

function escapeSingleQuotes(str: string): string {
  return str.replace(/'/g, "'\\''");
}

function escapeZshBrackets(str: string): string {
  return escapeSingleQuotes(str).replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

function getAllFlagTokens(): string[] {
  const tokens: string[] = [];
  for (const flag of FLAGS) {
    if (flag.short) tokens.push(flag.short);
    tokens.push(flag.long);
    if (flag.aliases) tokens.push(...flag.aliases);
  }
  return tokens;
}

function generateBashCompletion(): string {
  const subcommands = SUBCOMMANDS.map((s) => s.name).join(" ");
  const initTargets = [...VALID_INIT_TARGETS, "-h", "--help"].join(" ");
  const shells = [...VALID_COMPLETION_SHELLS, "-h", "--help"].join(" ");
  const formats = FORMAT_VALUES.join(" ");
  const hooks = HOOK_VALUES.join(" ");
  const flags = getAllFlagTokens().join(" ");

  return [
    "# bash completion for mutdiff",
    '# Enable with: eval "$(mutdiff completion bash)"',
    "",
    "_mutdiff_completions() {",
    "  local cur prev cmd",
    '  cur="${COMP_WORDS[COMP_CWORD]}"',
    '  prev=""',
    "  if [[ $COMP_CWORD -gt 0 ]]; then",
    '    prev="${COMP_WORDS[COMP_CWORD-1]}"',
    "  fi",
    '  cmd="${COMP_WORDS[1]:-}"',
    "",
    `  local subcommands="${subcommands}"`,
    `  local init_targets="${initTargets}"`,
    `  local completion_shells="${shells}"`,
    `  local formats="${formats}"`,
    `  local hooks="${hooks}"`,
    `  local flags="${flags}"`,
    "",
    '  if [[ "$cmd" == "init" && $COMP_CWORD -ge 2 ]]; then',
    '    COMPREPLY=( $(compgen -W "$init_targets" -- "$cur") )',
    "    return 0",
    "  fi",
    "",
    '  if [[ "$cmd" == "completion" && $COMP_CWORD -eq 2 ]]; then',
    '    COMPREPLY=( $(compgen -W "$completion_shells" -- "$cur") )',
    "    return 0",
    "  fi",
    "",
    '  if [[ "$cmd" == "languages" || "$cmd" == "completion" ]]; then',
    "    COMPREPLY=()",
    "    return 0",
    "  fi",
    "",
    '  case "$prev" in',
    "    --format)",
    '      COMPREPLY=( $(compgen -W "$formats" -- "$cur") )',
    "      return 0",
    "      ;;",
    "    --hook)",
    '      COMPREPLY=( $(compgen -W "$hooks" -- "$cur") )',
    "      return 0",
    "      ;;",
    "    --cwd|--test-cwd)",
    '      COMPREPLY=( $(compgen -d -- "$cur") )',
    "      return 0",
    "      ;;",
    "    --files)",
    '      COMPREPLY=( $(compgen -f -- "$cur") )',
    "      return 0",
    "      ;;",
    "    --base|--since|--commit|--filter|--prefix|--exclude|--test-cmd|--max|--max-mutants|--concurrency|-j|--min-score)",
    "      COMPREPLY=()",
    "      return 0",
    "      ;;",
    "  esac",
    "",
    "  if [[ $COMP_CWORD -eq 1 ]]; then",
    '    if [[ "$cur" == -* ]]; then',
    '      COMPREPLY=( $(compgen -W "$flags" -- "$cur") )',
    "    else",
    '      COMPREPLY=( $(compgen -W "$subcommands $flags" -- "$cur") )',
    "    fi",
    "    return 0",
    "  fi",
    "",
    '  COMPREPLY=( $(compgen -W "$flags" -- "$cur") )',
    "}",
    "",
    "complete -F _mutdiff_completions mutdiff",
  ].join("\n");
}

function generateZshCompletion(): string {
  const commandLines = SUBCOMMANDS.map(
    (s) => `    '${s.name}:${escapeSingleQuotes(s.description)}'`,
  );

  const argLines: string[] = [];
  for (const flag of FLAGS) {
    const desc = escapeZshBrackets(flag.description);
    const names = [flag.short, flag.long, ...(flag.aliases ?? [])].filter(
      (n): n is string => Boolean(n),
    );
    const prefix = flag.repeatable ? "*" : "";
    let valueSpec = "";
    if (flag.valueType === "dir") {
      valueSpec = ":directory:_directories";
    } else if (flag.valueType === "file") {
      valueSpec = ":files:_files";
    } else if (flag.valueType === "choices" && flag.choices) {
      valueSpec = `:value:(${flag.choices.join(" ")})`;
    } else if (flag.valueType === "string") {
      valueSpec = ":value:";
    }

    for (const name of names) {
      const equalsSuffix = name.startsWith("--") && flag.valueType !== "none" ? "=" : "";
      argLines.push(`    '${prefix}${name}${equalsSuffix}[${desc}]${valueSpec}'`);
    }
  }

  return [
    "#compdef mutdiff",
    "# zsh completion for mutdiff",
    '# Enable with: eval "$(mutdiff completion zsh)"',
    "",
    "_mutdiff() {",
    "  local context state state_descr line",
    "  typeset -A opt_args",
    "",
    "  local -a commands",
    "  commands=(",
    ...commandLines,
    "  )",
    "",
    "  _arguments -C \\",
    ...argLines.map((line) => `${line} \\`),
    "    '1:command:->command' \\",
    "    '*::arg:->args'",
    "",
    '  case "$state" in',
    "    command)",
    "      _describe -t commands 'mutdiff command' commands",
    "      ;;",
    "    args)",
    '      case "${words[1]}" in',
    "        init)",
    "          _arguments \\",
    "            '(-h --help)'{-h,--help}'[Show help message]' \\",
    `            '*:target:(${VALID_INIT_TARGETS.join(" ")})'`,
    "          ;;",
    "        completion)",
    "          _arguments \\",
    "            '(-h --help)'{-h,--help}'[Show help message]' \\",
    `            '1:shell:(${VALID_COMPLETION_SHELLS.join(" ")})'`,
    "          ;;",
    "      esac",
    "      ;;",
    "  esac",
    "}",
    "",
    'if [ "$funcstack[1]" = "_mutdiff" ]; then',
    '  _mutdiff "$@"',
    "else",
    "  compdef _mutdiff mutdiff",
    "fi",
  ].join("\n");
}

function generateFishCompletion(): string {
  const subcommandNames = SUBCOMMANDS.map((s) => s.name).join(" ");
  const lines: string[] = [
    "# fish completion for mutdiff",
    "# Save to: ~/.config/fish/completions/mutdiff.fish",
    "#   mutdiff completion fish > ~/.config/fish/completions/mutdiff.fish",
    "",
    "complete -c mutdiff -f",
    "",
    "# Subcommands",
  ];

  for (const sub of SUBCOMMANDS) {
    lines.push(
      `complete -c mutdiff -n "__fish_use_subcommand" -a "${sub.name}" -d '${escapeSingleQuotes(sub.description)}'`,
    );
  }

  lines.push("", "# Subcommand: init targets");
  for (const target of VALID_INIT_TARGETS) {
    lines.push(
      `complete -c mutdiff -n "__fish_seen_subcommand_from init" -a "${target}" -d 'Install ${target} integration'`,
    );
  }

  lines.push("", "# Subcommand: completion shells");
  for (const shell of VALID_COMPLETION_SHELLS) {
    lines.push(
      `complete -c mutdiff -n "__fish_seen_subcommand_from completion; and not __fish_seen_subcommand_from ${VALID_COMPLETION_SHELLS.join(" ")}" -a "${shell}" -d 'Generate ${shell} completion script'`,
    );
  }

  lines.push("", "# CLI flags");
  const topLevelCond = `not __fish_seen_subcommand_from ${subcommandNames}`;
  for (const flag of FLAGS) {
    const desc = escapeSingleQuotes(flag.description);
    const longNames = [flag.long, ...(flag.aliases ?? [])];
    for (let i = 0; i < longNames.length; i++) {
      const longName = longNames[i]!.replace(/^--/, "");
      const parts = [`complete -c mutdiff -n "${topLevelCond}"`];
      if (i === 0 && flag.short) {
        parts.push(`-s ${flag.short.replace(/^-/, "")}`);
      }
      parts.push(`-l ${longName}`);
      if (flag.valueType === "choices" && flag.choices) {
        parts.push(`-x -a "${flag.choices.join(" ")}"`);
      } else if (flag.valueType === "dir") {
        parts.push(`-r -a "(__fish_complete_directories)"`);
      } else if (flag.valueType === "file") {
        parts.push("-r -F");
      } else if (flag.valueType === "string") {
        parts.push("-r");
      }
      parts.push(`-d '${desc}'`);
      lines.push(parts.join(" "));
    }
  }

  return lines.join("\n");
}

export function generateCompletionScript(shell: string): string {
  if (!isValidCompletionShell(shell)) {
    throw new Error(
      `Unsupported shell "${shell}". Supported shells: ${VALID_COMPLETION_SHELLS.join(", ")}.`,
    );
  }
  switch (shell) {
    case "bash":
      return generateBashCompletion();
    case "zsh":
      return generateZshCompletion();
    case "fish":
      return generateFishCompletion();
  }
}
