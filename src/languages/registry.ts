import path from "node:path";
import type { SupportedLanguageId } from "../types.js";

export interface LanguageSpec {
  id: SupportedLanguageId;
  displayName: string;
  wasmName: string;
  extensions: string[];
  trueLiteral: string;
  falseLiteral: string;
  /** AST node types representing `if` statements/expressions */
  ifNodeTypes: Set<string>;
  /** AST node types representing binary/comparison/logical operations */
  binaryNodeTypes: Set<string>;
  /** AST node types representing unary negation (`!x`, `not x`) */
  unaryNodeTypes: Set<string>;
  /** AST node types representing boolean literals */
  boolNodeTypes: Set<string>;
  /** AST node types representing return / throw / raise statements (used to classify CRITICAL guards) */
  exitNodeTypes: Set<string>;
  /** AST node types representing function/method calls or macros (checked for logging skip) */
  callNodeTypes: Set<string>;
  /** Subtree node types to completely ignore (types, imports, comments) */
  ignoreSubtreeTypes: Set<string>;
  /** Logging receiver/function prefixes to skip */
  logCallPatterns: RegExp[];
  /** Comment prefix for inline suppression (`mutdiff-ignore`) */
  commentPrefix: string;
  /** Whether boolean expressions can safely be wrapped in Mutant Schemata */
  supportsBooleanSchemata: boolean;
  /** Emit a compile-once Mutant Schemata expression for a boolean expression */
  wrapBooleanSchema: (id: string, mutatedExpr: string, originalExpr: string) => string;
}

const JS_LIKE_SPEC = {
  trueLiteral: "true",
  falseLiteral: "false",
  ifNodeTypes: new Set(["if_statement"]),
  binaryNodeTypes: new Set(["binary_expression"]),
  unaryNodeTypes: new Set(["unary_expression"]),
  boolNodeTypes: new Set(["true", "false"]),
  exitNodeTypes: new Set(["return_statement", "throw_statement"]),
  callNodeTypes: new Set(["call_expression"]),
  ignoreSubtreeTypes: new Set([
    "import_statement",
    "type_alias_declaration",
    "interface_declaration",
    "type_annotation",
    "comment",
  ]),
  logCallPatterns: [
    /^console\./,
    /^(logger|log|pino|winston)\./i,
    /^debug\(/,
  ],
  commentPrefix: "//",
  supportsBooleanSchemata: true,
  wrapBooleanSchema: (id: string, mut: string, orig: string) =>
    `(typeof process !== "undefined" && process.env.__MUTDIFF_ID === "${id}" ? (${mut}) : (${orig}))`,
};

const LANGUAGES: LanguageSpec[] = [
  {
    ...JS_LIKE_SPEC,
    id: "typescript",
    displayName: "TypeScript",
    wasmName: "typescript",
    extensions: [".ts", ".mts", ".cts"],
  },
  {
    ...JS_LIKE_SPEC,
    id: "tsx",
    displayName: "TSX",
    wasmName: "tsx",
    extensions: [".tsx"],
  },
  {
    ...JS_LIKE_SPEC,
    id: "javascript",
    displayName: "JavaScript",
    wasmName: "javascript",
    extensions: [".js", ".jsx", ".mjs", ".cjs"],
  },
  {
    id: "python",
    displayName: "Python",
    wasmName: "python",
    extensions: [".py"],
    trueLiteral: "True",
    falseLiteral: "False",
    ifNodeTypes: new Set(["if_statement", "elif_clause"]),
    binaryNodeTypes: new Set(["boolean_operator", "comparison_operator", "binary_operator"]),
    unaryNodeTypes: new Set(["not_operator"]),
    boolNodeTypes: new Set(["true", "false"]),
    exitNodeTypes: new Set(["return_statement", "raise_statement"]),
    callNodeTypes: new Set(["call"]),
    ignoreSubtreeTypes: new Set([
      "import_statement",
      "import_from_statement",
      "type",
      "comment",
    ]),
    logCallPatterns: [/^print\(/, /^(logging|logger|log)\./i],
    commentPrefix: "#",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `((${mut}) if __import__("os").environ.get("__MUTDIFF_ID") == "${id}" else (${orig}))`,
  },
  {
    id: "go",
    displayName: "Go",
    wasmName: "go",
    extensions: [".go"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_statement"]),
    binaryNodeTypes: new Set(["binary_expression"]),
    unaryNodeTypes: new Set(["unary_expression"]),
    boolNodeTypes: new Set(["true", "false"]),
    exitNodeTypes: new Set(["return_statement"]),
    callNodeTypes: new Set(["call_expression"]),
    ignoreSubtreeTypes: new Set([
      "import_declaration",
      "package_clause",
      "type_declaration",
      "comment",
    ]),
    logCallPatterns: [/^fmt\.Print/, /^(log|slog|zap|zerolog)\./i],
    commentPrefix: "//",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `(func() bool { if __mutdiff_os.Getenv("__MUTDIFF_ID") == "${id}" { return (${mut}) }; return (${orig}) }())`,
  },
  {
    id: "rust",
    displayName: "Rust",
    wasmName: "rust",
    extensions: [".rs"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_expression"]),
    binaryNodeTypes: new Set(["binary_expression"]),
    unaryNodeTypes: new Set(["unary_expression"]),
    boolNodeTypes: new Set(["boolean_literal"]),
    exitNodeTypes: new Set(["return_expression"]),
    callNodeTypes: new Set(["call_expression", "macro_invocation"]),
    ignoreSubtreeTypes: new Set([
      "use_declaration",
      "attribute_item",
      "line_comment",
      "block_comment",
    ]),
    logCallPatterns: [/^(println|eprintln|dbg|print|eprint|tracing::|log::)/],
    commentPrefix: "//",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `(if ::std::env::var("__MUTDIFF_ID").as_deref() == Ok("${id}") { ${mut} } else { ${orig} })`,
  },
  {
    id: "java",
    displayName: "Java",
    wasmName: "java",
    extensions: [".java"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_statement"]),
    binaryNodeTypes: new Set(["binary_expression"]),
    unaryNodeTypes: new Set(["unary_expression"]),
    boolNodeTypes: new Set(["true", "false"]),
    exitNodeTypes: new Set(["return_statement", "throw_statement"]),
    callNodeTypes: new Set(["method_invocation"]),
    ignoreSubtreeTypes: new Set([
      "import_declaration",
      "package_declaration",
      "line_comment",
      "block_comment",
    ]),
    logCallPatterns: [/^System\.(out|err)\./, /^(log|logger)\./i],
    commentPrefix: "//",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `("${id}".equals(System.getenv("__MUTDIFF_ID")) ? (${mut}) : (${orig}))`,
  },
  {
    id: "php",
    displayName: "PHP",
    wasmName: "php",
    extensions: [".php"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_statement", "else_if_clause"]),
    binaryNodeTypes: new Set(["binary_expression"]),
    unaryNodeTypes: new Set(["unary_op_expression"]),
    boolNodeTypes: new Set(["boolean"]),
    exitNodeTypes: new Set(["return_statement", "throw_expression"]),
    callNodeTypes: new Set(["function_call_expression", "member_call_expression"]),
    ignoreSubtreeTypes: new Set(["namespace_use_declaration", "comment"]),
    logCallPatterns: [/^(var_dump|print_r|error_log|Log::)/i],
    commentPrefix: "//",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `(\\getenv("__MUTDIFF_ID") === "${id}" ? (${mut}) : (${orig}))`,
  },
  {
    id: "ruby",
    displayName: "Ruby",
    wasmName: "ruby",
    extensions: [".rb"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if", "elsif"]),
    binaryNodeTypes: new Set(["binary"]),
    unaryNodeTypes: new Set(["unary"]),
    boolNodeTypes: new Set(["true", "false"]),
    exitNodeTypes: new Set(["return"]),
    callNodeTypes: new Set(["call"]),
    ignoreSubtreeTypes: new Set(["comment"]),
    logCallPatterns: [/^(puts|p|pp|print|Rails\.logger|logger)\b/],
    commentPrefix: "#",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `(ENV["__MUTDIFF_ID"] == "${id}" ? (${mut}) : (${orig}))`,
  },
  {
    id: "csharp",
    displayName: "C#",
    wasmName: "c_sharp",
    extensions: [".cs"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_statement"]),
    binaryNodeTypes: new Set(["binary_expression"]),
    unaryNodeTypes: new Set(["prefix_unary_expression"]),
    boolNodeTypes: new Set(["boolean_literal"]),
    exitNodeTypes: new Set(["return_statement", "throw_statement"]),
    callNodeTypes: new Set(["invocation_expression"]),
    ignoreSubtreeTypes: new Set(["using_directive", "comment"]),
    logCallPatterns: [/^Console\.Write/, /^_?logger\./i],
    commentPrefix: "//",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `(System.Environment.GetEnvironmentVariable("__MUTDIFF_ID") == "${id}" ? (${mut}) : (${orig}))`,
  },
  {
    id: "kotlin",
    displayName: "Kotlin",
    wasmName: "kotlin",
    extensions: [".kt", ".kts"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_expression"]),
    binaryNodeTypes: new Set([
      "comparison_expression",
      "equality_expression",
      "conjunction_expression",
      "disjunction_expression",
      "infix_expression",
    ]),
    unaryNodeTypes: new Set(["prefix_expression"]),
    boolNodeTypes: new Set(["boolean_literal"]),
    exitNodeTypes: new Set(["jump_expression"]),
    callNodeTypes: new Set(["call_expression"]),
    ignoreSubtreeTypes: new Set(["import_header", "package_header", "line_comment", "multiline_comment"]),
    logCallPatterns: [/^(println|print|logger\.|log\.)/i],
    commentPrefix: "//",
    supportsBooleanSchemata: true,
    wrapBooleanSchema: (id, mut, orig) =>
      `(if (System.getenv("__MUTDIFF_ID") == "${id}") (${mut}) else (${orig}))`,
  },
  {
    id: "cpp",
    displayName: "C/C++",
    wasmName: "cpp",
    extensions: [".c", ".cc", ".cpp", ".cxx", ".h", ".hpp"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_statement"]),
    binaryNodeTypes: new Set(["binary_expression"]),
    unaryNodeTypes: new Set(["unary_expression"]),
    boolNodeTypes: new Set(["true", "false"]),
    exitNodeTypes: new Set(["return_statement", "throw_statement"]),
    callNodeTypes: new Set(["call_expression"]),
    ignoreSubtreeTypes: new Set(["preproc_include", "comment"]),
    logCallPatterns: [/^(printf|fprintf|std::cout|std::cerr)/],
    commentPrefix: "//",
    supportsBooleanSchemata: false, // Safer in single-mutant mode due to <cstdlib> include
    wrapBooleanSchema: (_id, mut) => mut,
  },
  {
    id: "swift",
    displayName: "Swift",
    wasmName: "swift",
    extensions: [".swift"],
    trueLiteral: "true",
    falseLiteral: "false",
    ifNodeTypes: new Set(["if_statement", "guard_statement"]),
    binaryNodeTypes: new Set([
      "comparison_expression",
      "equality_expression",
      "conjunction_expression",
      "disjunction_expression",
      "infix_expression",
    ]),
    unaryNodeTypes: new Set(["prefix_expression"]),
    boolNodeTypes: new Set(["boolean_literal"]),
    exitNodeTypes: new Set(["control_transfer_statement"]),
    callNodeTypes: new Set(["call_expression"]),
    ignoreSubtreeTypes: new Set(["import_declaration", "comment", "multiline_comment"]),
    logCallPatterns: [/^(print|debugPrint|NSLog)\(/],
    commentPrefix: "//",
    supportsBooleanSchemata: false,
    wrapBooleanSchema: (_id, mut) => mut,
  },
];

const BY_EXT = new Map<string, LanguageSpec>();
const BY_ID = new Map<SupportedLanguageId, LanguageSpec>();

for (const spec of LANGUAGES) {
  BY_ID.set(spec.id, spec);
  for (const ext of spec.extensions) {
    BY_EXT.set(ext, spec);
  }
}

export function getLanguageForFile(filePath: string): LanguageSpec | null {
  const ext = path.extname(filePath).toLowerCase();
  return BY_EXT.get(ext) ?? null;
}

export function getLanguageById(id: SupportedLanguageId): LanguageSpec | undefined {
  return BY_ID.get(id);
}

export function listSupportedLanguages(): LanguageSpec[] {
  return [...LANGUAGES];
}
