export type Severity = "CRITICAL" | "HIGH" | "MEDIUM";

export type MutantKind =
  | "guard-bypass"
  | "cond-false"
  | "cond-true"
  | "boundary"
  | "equality"
  | "logic"
  | "nullish"
  | "ternary"
  | "arithmetic"
  | "negation"
  | "return-bool";

export type MutantStatus = "KILLED" | "SURVIVED" | "TIMEOUT" | "SKIPPED" | "ERROR";

export type SupportedLanguageId =
  | "typescript"
  | "tsx"
  | "javascript"
  | "python"
  | "go"
  | "rust"
  | "java"
  | "php"
  | "ruby"
  | "csharp"
  | "kotlin"
  | "cpp"
  | "swift";

export interface Mutant {
  /** 1-based string ID assigned during a run */
  id: string;
  /** Stable deterministic hash for caching verdicts across runs */
  fingerprint: string;
  /** Repo-relative POSIX file path */
  file: string;
  /** Absolute file path on disk */
  absPath: string;
  language: SupportedLanguageId;
  /** 1-based start line */
  line: number;
  /** 1-based start column */
  column: number;
  /** Exact UTF-16 code-unit start offset in JS source string (matches web-tree-sitter) */
  startIndex: number;
  /** Exact UTF-16 code-unit end offset in JS source string (matches web-tree-sitter) */
  endIndex: number;
  severity: Severity;
  kind: MutantKind;
  /** Exact original source slice at [startIndex, endIndex) */
  originalCode: string;
  /** Exact replacement code slice (standalone, without schemata wrapper) */
  mutatedCode: string;
  /** Full original source line where this mutation starts */
  sourceLine: string;
  /** Full mutated source line preview */
  mutatedLine: string;
  /** ±2 lines of surrounding code context */
  codeContext: string;
  /** Enclosing function/method name if detected by Tree-sitter */
  enclosingFn?: string;
  /** Language-appropriate inline suppression syntax */
  suppressionSyntax: string;
  /** Human-readable description of the mutation */
  description: string;
  /** Whether the mutated slice is safe for compile-once Mutant Schemata */
  isBooleanExpr: boolean;
}

export interface MutantResult {
  mutant: Mutant;
  status: MutantStatus;
  durationMs: number;
  cached: boolean;
  /** Snippet of test/compiler output if helpful for diagnostics */
  errorSnippet?: string;
}

export interface DiffChange {
  /** Repo-relative POSIX path */
  file: string;
  /** 1-based line numbers added or modified */
  lines: Set<number>;
}

export interface DiffSelection {
  changes: DiffChange[];
  /** True when the git diff only touched test files and source files were reverse-resolved */
  reverseResolvedFromTests: boolean;
  /** Test files that were changed in the diff */
  changedTestFiles: string[];
}

export interface ProgressEvent {
  phase: "parsing" | "preparing" | "running" | "done";
  completed: number;
  total: number;
  killed: number;
  survived: number;
  elapsedMs: number;
  detail?: string;
}

export type OutputFormat = "terminal" | "agent" | "json" | "markdown" | "sarif" | "junit";

export interface MutdiffOptions {
  cwd: string;
  base?: string;
  commit?: string;
  staged?: boolean;
  files?: string[];
  filter?: string;
  exclude?: string[];
  testCmd?: string;
  testCwd?: string;
  maxMutants: number;
  concurrency: number;
  minScore?: number;
  noCache?: boolean;
  noSchemata?: boolean;
  dryRun?: boolean;
  format: OutputFormat;
  hook?: "claude";
  annotations?: boolean;
  verbose?: boolean;
  onProgress?: (event: ProgressEvent) => void;
}

export interface RunSummary {
  tested: number;
  totalCandidates: number;
  truncated: number;
  ignoredLines: number;
  killed: number;
  survived: number;
  timedOut: number;
  errors: number;
  cachedHits: number;
  waves: number;
  score: number;
  baselineMs: number;
  totalMs: number;
  runnerName: string;
  usedSchemata: boolean;
  reverseResolvedFromTests: boolean;
}

export interface MutdiffReport {
  version: string;
  repoRoot: string;
  diffRef: string;
  summary: RunSummary;
  results: MutantResult[];
}
