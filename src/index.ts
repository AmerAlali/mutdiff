export { runMutdiff, MUTDIFF_VERSION } from "./engine/runner.js";
export { extractMutantsFromSource } from "./ast/mutators.js";
export { collectDiffSelection, parseUnifiedDiff } from "./diff/git-diff.js";
export { getLanguageForFile, listSupportedLanguages } from "./languages/registry.js";
export { applySchemataToSource, applySingleMutantToSource } from "./languages/schemata.js";
export { formatTerminalReport } from "./reporters/terminal.js";
export { formatAgentReport, formatClaudeStopHook, formatJsonReport } from "./reporters/agent.js";
export { formatGitHubAnnotations, formatMarkdownReport } from "./reporters/markdown.js";
export { formatJunitReport } from "./reporters/junit.js";
export type {
  Mutant,
  MutantKind,
  MutantResult,
  MutantStatus,
  MutdiffOptions,
  MutdiffReport,
  RunSummary,
  Severity,
  SupportedLanguageId,
} from "./types.js";
