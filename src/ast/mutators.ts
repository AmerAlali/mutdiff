import crypto from "node:crypto";
import type Parser from "web-tree-sitter";
import type { LanguageSpec } from "../languages/registry.js";
import type { Mutant, MutantKind, Severity } from "../types.js";
import { parseSource } from "./parser.js";

export const SEVERITY_RANK: Record<Severity, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
};

const BOUNDARY_MAP: Record<string, string> = {
  ">=": ">",
  "<=": "<",
  ">": ">=",
  "<": "<=",
};

const EQUALITY_MAP: Record<string, string> = {
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
};

const LOGIC_MAP: Record<string, string> = {
  "&&": "||",
  "||": "&&",
  and: "or",
  or: "and",
};

const ARITH_MAP: Record<string, string> = {
  "+": "-",
  "-": "+",
};

const COMMENT_NODE_TYPES = new Set([
  "comment",
  "line_comment",
  "block_comment",
  "multiline_comment",
]);

const STRING_NODE_TYPES = new Set([
  "string",
  "string_literal",
  "template_string",
  "interpreted_string_literal",
  "raw_string_literal",
  "line_string_literal",
  "encapsed_string",
  "concatenated_string",
]);

const FUNCTION_NODE_TYPES = new Set([
  "function_declaration",
  "function_definition",
  "method_definition",
  "method_declaration",
  "function_item",
  "method",
  "arrow_function",
  "function_expression",
]);

const TERNARY_NODE_TYPES = new Set([
  "ternary_expression",
  "conditional_expression",
]);

function makeFingerprint(
  file: string,
  kind: MutantKind,
  line: number,
  column: number,
  orig: string,
  mut: string,
): string {
  return crypto
    .createHash("sha256")
    .update(`${file}|${kind}|${line}:${column}|${orig}|${mut}`)
    .digest("hex")
    .slice(0, 16);
}

function isLineSuppressed(lines: string[], lineNo: number): boolean {
  const curr = lines[lineNo - 1] ?? "";
  const prev = lines[lineNo - 2] ?? "";
  // Negative lookahead prevents `mutdiff-ignore-next-line` from double-counting on its own line!
  return (
    /(?:\/\/|#|\/\*)\s*mutdiff-ignore(?!-next-line)\b/i.test(curr) ||
    /(?:\/\/|#|\/\*)\s*mutdiff-ignore-next-line\b/i.test(prev)
  );
}

function nonCommentNamedChildren(node: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const out: Parser.SyntaxNode[] = [];
  for (let i = 0; i < node.namedChildCount; i++) {
    const ch = node.namedChild(i);
    if (ch && !COMMENT_NODE_TYPES.has(ch.type)) {
      out.push(ch);
    }
  }
  return out;
}

function isLoggingSubtree(node: Parser.SyntaxNode, spec: LanguageSpec): boolean {
  if (!spec.callNodeTypes.has(node.type)) return false;
  const text = node.text.trim();
  return spec.logCallPatterns.some((re) => re.test(text));
}

function subtreeHasExit(node: Parser.SyntaxNode | null, spec: LanguageSpec): boolean {
  if (!node) return false;
  if (spec.exitNodeTypes.has(node.type)) return true;
  for (let i = 0; i < node.namedChildCount; i++) {
    const child = node.namedChild(i);
    if (child && subtreeHasExit(child, spec)) return true;
  }
  return false;
}

function subtreeHasType(node: Parser.SyntaxNode, targetTypes: Set<string>): boolean {
  if (targetTypes.has(node.type)) return true;
  for (let i = 0; i < node.namedChildCount; i++) {
    const ch = node.namedChild(i);
    if (ch && subtreeHasType(ch, targetTypes)) return true;
  }
  return false;
}

function findEnclosingFunctionName(node: Parser.SyntaxNode): string | undefined {
  let cur: Parser.SyntaxNode | null = node.parent;
  while (cur) {
    if (FUNCTION_NODE_TYPES.has(cur.type)) {
      const nameNode = cur.childForFieldName("name");
      if (nameNode) return nameNode.text.trim();
      // Arrow function assigned to `const foo = (...) => ...`
      if (cur.parent?.type === "variable_declarator") {
        const varName = cur.parent.childForFieldName("name");
        if (varName) return varName.text.trim();
      }
      return undefined;
    }
    cur = cur.parent;
  }
  return undefined;
}

function buildCodeContext(lines: string[], lineNo: number): string {
  const start = Math.max(1, lineNo - 2);
  const end = Math.min(lines.length, lineNo + 2);
  const width = String(end).length;
  const out: string[] = [];
  for (let ln = start; ln <= end; ln++) {
    const marker = ln === lineNo ? ">" : " ";
    out.push(`${marker} ${String(ln).padStart(width)} | ${lines[ln - 1] ?? ""}`);
  }
  return out.join("\n");
}

function buildMutatedLine(
  lines: string[],
  node: Parser.SyntaxNode,
  mutatedCode: string,
): { sourceLine: string; mutatedLine: string } {
  const lineIdx = node.startPosition.row;
  const sourceLine = lines[lineIdx] ?? "";
  if (node.startPosition.row === node.endPosition.row) {
    const startCol = node.startPosition.column;
    const endCol = node.endPosition.column;
    const mutatedLine =
      sourceLine.slice(0, startCol) + mutatedCode + sourceLine.slice(endCol);
    return { sourceLine, mutatedLine };
  }
  return { sourceLine, mutatedLine: mutatedCode };
}

function unwrapConditionNode(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  if (
    node.type === "parenthesized_expression" ||
    node.type === "condition_clause" ||
    node.type === "condition"
  ) {
    const inner = nonCommentNamedChildren(node);
    if (inner.length !== 1) return null;
    if (inner[0]!.type === "declaration" || inner[0]!.type === "init_statement") {
      return null;
    }
    return unwrapConditionNode(inner[0]!);
  }
  return node;
}

function findOperatorChild(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  const opByField = node.childForFieldName("operator");
  if (opByField) return opByField;

  for (let i = 0; i < node.childCount; i++) {
    const ch = node.child(i);
    if (!ch) continue;
    const t = ch.text.trim();
    if (
      t in BOUNDARY_MAP ||
      t in EQUALITY_MAP ||
      t in LOGIC_MAP ||
      t === "??" ||
      t in ARITH_MAP
    ) {
      return ch;
    }
  }
  return null;
}

function isSimpleLoopCounterComparison(node: Parser.SyntaxNode): boolean {
  let cur: Parser.SyntaxNode | null = node.parent;
  while (cur) {
    if (
      cur.type === "for_statement" ||
      cur.type === "for_clause" ||
      cur.type === "while_statement"
    ) {
      const cond = cur.childForFieldName("condition");
      if (cond && node.startIndex >= cond.startIndex && node.endIndex <= cond.endIndex) {
        return true;
      }
    }
    cur = cur.parent;
  }
  return false;
}

function isInsideLoopUpdate(node: Parser.SyntaxNode): boolean {
  let cur: Parser.SyntaxNode | null = node.parent;
  while (cur) {
    if (cur.type === "for_statement" || cur.type === "for_clause") {
      const upd = cur.childForFieldName("increment") ?? cur.childForFieldName("update");
      if (upd && node.startIndex >= upd.startIndex && node.endIndex <= upd.endIndex) {
        return true;
      }
    }
    cur = cur.parent;
  }
  return false;
}

function isEnvOrSsrGuard(condText: string): boolean {
  return /\b(typeof\s+(window|document|globalThis)|process\.env\.NODE_ENV)\b/.test(condText);
}

function isEmptyDefaultLiteral(text: string): boolean {
  const t = text.trim();
  return (
    t === '""' ||
    t === "''" ||
    t === "``" ||
    t === "[]" ||
    t === "{}" ||
    t === "0" ||
    t === "null" ||
    t === "undefined" ||
    t === "None"
  );
}

function isDefinitelyNumericBinary(node: Parser.SyntaxNode): boolean {
  // Only mutate `+`/`-` when neither side is a string/template literal AND at least one side is a numeric literal!
  // This avoids string concatenation noise (`"hello " + name`) while catching real off-by-one/pricing/TTL math (`idx + 1`, `ttl - 60`).
  if (subtreeHasType(node, STRING_NODE_TYPES)) return false;
  const kids = nonCommentNamedChildren(node);
  if (kids.length < 2) return false;
  const numPattern = /^\d+(?:_\d+)*(?:\.\d+)?$/;
  return kids.some((k) => numPattern.test(k.text.trim()));
}

const RUST_LET_NODE_TYPES = new Set(["let_condition", "let_chain"]);
const PATTERN_BINDING_TYPES = new Set([
  "instanceof_expression",
  "is_pattern_expression",
  "declaration_pattern",
]);

function isRustTestItem(node: Parser.SyntaxNode, spec: LanguageSpec): boolean {
  if (spec.id !== "rust") return false;
  if (node.type !== "mod_item" && node.type !== "function_item") return false;
  let prev = node.previousNamedSibling;
  while (prev && (prev.type === "attribute_item" || COMMENT_NODE_TYPES.has(prev.type))) {
    if (prev.type === "attribute_item") {
      const txt = prev.text.replace(/\s+/g, "");
      if (txt.includes("cfg(test)") || txt === "#[test]" || txt.includes("::test]")) {
        return true;
      }
    }
    prev = prev.previousNamedSibling;
  }
  return false;
}

function isRustConstFn(node: Parser.SyntaxNode, spec: LanguageSpec): boolean {
  if (spec.id !== "rust" || node.type !== "function_item") return false;
  return /^\s*(pub(\([^)]*\))?\s+)?const\s+fn\b/.test(node.text);
}

function isUnsupportedIfCondition(
  ifNode: Parser.SyntaxNode,
  cond: Parser.SyntaxNode,
  spec: LanguageSpec,
): boolean {
  if (spec.id === "rust" && subtreeHasType(cond, RUST_LET_NODE_TYPES)) {
    return true;
  }
  if (spec.id === "swift") {
    const trimmed = ifNode.text.trimStart();
    if (/^(if|guard)\s+(let|var|case)\b/.test(trimmed)) return true;
  }
  if (spec.id === "cpp") {
    const rawCond = ifNode.childForFieldName("condition");
    if (rawCond && subtreeHasType(rawCond, new Set(["declaration", "init_statement"]))) {
      return true;
    }
  }
  if (spec.id === "java" || spec.id === "csharp") {
    if (subtreeHasType(cond, PATTERN_BINDING_TYPES) && /\b(instanceof|is)\s+\w+\s+\w+/.test(cond.text)) {
      return true;
    }
  }
  return false;
}

function isDirectReturnBool(node: Parser.SyntaxNode, spec: LanguageSpec): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (spec.exitNodeTypes.has(parent.type)) return true;
  if (
    (parent.type === "expression_list" || parent.type === "argument_list") &&
    parent.namedChildCount === 1 &&
    parent.parent &&
    spec.exitNodeTypes.has(parent.parent.type)
  ) {
    return true;
  }
  return false;
}

export interface ExtractMutantsOptions {
  file: string;
  absPath: string;
  source: string;
  changedLines: Set<number>;
  spec: LanguageSpec;
}

export interface ExtractMutantsResult {
  mutants: Mutant[];
  ignoredLines: number;
}

export async function extractMutantsWithStats(
  opts: ExtractMutantsOptions,
): Promise<ExtractMutantsResult> {
  const { file, absPath, source, changedLines, spec } = opts;
  const lines = source.split(/\r?\n/);

  // Count how many diffed lines carry an inline `mutdiff-ignore` suppression (anti-cheat transparency!)
  let ignoredLines = 0;
  for (const ln of changedLines) {
    if (isLineSuppressed(lines, ln)) ignoredLines++;
  }

  const tree = await parseSource(source, spec);
  const candidates: Mutant[] = [];
  const seenKeys = new Set<string>();
  const suppressionSyntax = `${spec.commentPrefix} mutdiff-ignore: <reason>`;

  try {
    const pushCandidate = (
      node: Parser.SyntaxNode,
      severity: Severity,
      kind: MutantKind,
      mutatedCode: string,
      description: string,
      isBooleanExpr: boolean,
    ) => {
      const line = node.startPosition.row + 1;
      const column = node.startPosition.column + 1;
      if (!changedLines.has(line)) return;
      if (isLineSuppressed(lines, line)) return;

      const originalCode = source.slice(node.startIndex, node.endIndex);
      if (!originalCode || originalCode === mutatedCode) return;
      if (originalCode.length > 180) return;

      const dedupKey = `${node.startIndex}:${node.endIndex}:${mutatedCode}`;
      if (seenKeys.has(dedupKey)) return;
      seenKeys.add(dedupKey);

      const { sourceLine, mutatedLine } = buildMutatedLine(lines, node, mutatedCode);

      candidates.push({
        id: "",
        fingerprint: makeFingerprint(file, kind, line, column, originalCode, mutatedCode),
        file,
        absPath,
        language: spec.id,
        line,
        column,
        startIndex: node.startIndex,
        endIndex: node.endIndex,
        severity,
        kind,
        originalCode,
        mutatedCode,
        sourceLine,
        mutatedLine,
        codeContext: buildCodeContext(lines, line),
        enclosingFn: findEnclosingFunctionName(node),
        suppressionSyntax,
        description,
        isBooleanExpr,
      });
    };

    const visit = (node: Parser.SyntaxNode) => {
      if (spec.ignoreSubtreeTypes.has(node.type)) return;
      if (COMMENT_NODE_TYPES.has(node.type)) return;
      if (isLoggingSubtree(node, spec)) return;
      if (isRustTestItem(node, spec)) return;
      if (isRustConstFn(node, spec)) return;

      const startLine = node.startPosition.row + 1;
      const endLine = node.endPosition.row + 1;
      let touchesChangedLine = false;
      for (const ln of changedLines) {
        if (ln >= startLine && ln <= endLine) {
          touchesChangedLine = true;
          break;
        }
      }
      if (!touchesChangedLine) return;

      // 1. CRITICAL / HIGH: `if (cond)` -> `false` (and `true` for non-early-exit branches!)
      if (spec.ifNodeTypes.has(node.type)) {
        const nonCommentKids = nonCommentNamedChildren(node);
        const rawCond = node.childForFieldName("condition") ?? nonCommentKids[0] ?? null;
        const cond = rawCond ? unwrapConditionNode(rawCond) : null;
        if (cond && !isUnsupportedIfCondition(node, cond, spec)) {
          const condText = cond.text.trim();
          if (
            condText !== spec.trueLiteral &&
            condText !== spec.falseLiteral &&
            condText.length > 0 &&
            !condText.includes(":=")
          ) {
            const consequence =
              node.childForFieldName("consequence") ??
              node.childForFieldName("body") ??
              nonCommentKids[1] ??
              null;
            const isGuard = subtreeHasExit(consequence, spec);
            const isEnv = isEnvOrSsrGuard(condText);
            const sev: Severity = isEnv ? "MEDIUM" : isGuard ? "CRITICAL" : "HIGH";

            pushCandidate(
              cond,
              sev,
              isGuard ? "guard-bypass" : "cond-false",
              spec.falseLiteral,
              isGuard
                ? `Bypass early-exit guard (${condText} → ${spec.falseLiteral})`
                : `Force branch false (${condText} → ${spec.falseLiteral})`,
              true,
            );

            // For non-guard `if (isAdmin) { deleteUser() }`, ALSO test forcing `true`
            // so tests prove unauthorized callers do NOT enter the branch!
            if (!isGuard && !isEnv) {
              pushCandidate(
                cond,
                "HIGH",
                "cond-true",
                spec.trueLiteral,
                `Force branch always true (${condText} → ${spec.trueLiteral})`,
                true,
              );
            }
          }
        }
      }

      // 2. HIGH: Ternary condition mutation (`cond ? a : b` -> `false ? a : b`)
      if (TERNARY_NODE_TYPES.has(node.type)) {
        const rawCond =
          node.childForFieldName("condition") ?? nonCommentNamedChildren(node)[0] ?? null;
        const cond = rawCond ? unwrapConditionNode(rawCond) : null;
        if (cond) {
          const condText = cond.text.trim();
          if (condText && condText !== spec.falseLiteral && condText !== spec.trueLiteral) {
            pushCandidate(
              cond,
              "HIGH",
              "ternary",
              spec.falseLiteral,
              `Force ternary condition false (${condText} → ${spec.falseLiteral})`,
              true,
            );
          }
        }
      }

      // 3. HIGH / MEDIUM: Binary operators (boundary, equality, logic, nullish ??, numeric +/-)
      if (spec.binaryNodeTypes.has(node.type) && !isSimpleLoopCounterComparison(node)) {
        const opNode = findOperatorChild(node);
        if (opNode) {
          const op = opNode.text.trim();
          const relStart = opNode.startIndex - node.startIndex;
          const relEnd = opNode.endIndex - node.startIndex;

          if (op in BOUNDARY_MAP) {
            const repl = BOUNDARY_MAP[op]!;
            const mutExpr = node.text.slice(0, relStart) + repl + node.text.slice(relEnd);
            pushCandidate(node, "HIGH", "boundary", mutExpr, `Boundary shift (${op} → ${repl})`, true);
          } else if (op in EQUALITY_MAP) {
            const repl = EQUALITY_MAP[op]!;
            const mutExpr = node.text.slice(0, relStart) + repl + node.text.slice(relEnd);
            pushCandidate(
              node,
              isEnvOrSsrGuard(node.text) ? "MEDIUM" : "HIGH",
              "equality",
              mutExpr,
              `Invert equality (${op} → ${repl})`,
              true,
            );
          } else if (op in LOGIC_MAP) {
            const repl = LOGIC_MAP[op]!;
            const mutExpr = node.text.slice(0, relStart) + repl + node.text.slice(relEnd);
            const nonCommentKids = nonCommentNamedChildren(node);
            const rhsNode = node.childForFieldName("right") ?? nonCommentKids[1] ?? null;
            const isDefaultFallback =
              (op === "||" || op === "or") &&
              rhsNode !== null &&
              isEmptyDefaultLiteral(rhsNode.text);
            pushCandidate(
              node,
              isDefaultFallback ? "MEDIUM" : "HIGH",
              "logic",
              mutExpr,
              `Swap logical operator (${op} → ${repl})`,
              true,
            );
          } else if (op === "??") {
            // Nullish coalescing -> logical OR (catches missing 0 / "" / false edge-case tests!)
            const mutExpr = node.text.slice(0, relStart) + "||" + node.text.slice(relEnd);
            const dynamicSchemata =
              spec.id === "typescript" ||
              spec.id === "tsx" ||
              spec.id === "javascript" ||
              spec.id === "php";
            pushCandidate(
              node,
              "HIGH",
              "nullish",
              mutExpr,
              `Weaken nullish coalescing (?? → ||)`,
              dynamicSchemata,
            );
          } else if (
            op in ARITH_MAP &&
            !isInsideLoopUpdate(node) &&
            isDefinitelyNumericBinary(node)
          ) {
            const repl = ARITH_MAP[op]!;
            const mutExpr = node.text.slice(0, relStart) + repl + node.text.slice(relEnd);
            // Dynamic languages safely wrap numeric expressions in schemata; statically typed languages use isolated mode
            const safeSchemata =
              spec.id === "typescript" ||
              spec.id === "tsx" ||
              spec.id === "javascript" ||
              spec.id === "python" ||
              spec.id === "ruby" ||
              spec.id === "php";
            pushCandidate(
              node,
              "MEDIUM",
              "arithmetic",
              mutExpr,
              `Flip numeric operator (${op} → ${repl})`,
              safeSchemata,
            );
          }
        }
      }

      // 4. HIGH: Unary boolean negation removal (`!x` -> `x`, `not x` -> `x`)
      if (spec.unaryNodeTypes.has(node.type)) {
        const text = node.text.trim();
        const isBang = text.startsWith("!") && !text.startsWith("!=");
        const isPyNot = spec.id === "python" && node.type === "not_operator";
        if (isBang || isPyNot) {
          const arg =
            node.childForFieldName("argument") ??
            node.childForFieldName("operand") ??
            nonCommentNamedChildren(node)[0];
          if (arg && arg.text.trim().length > 0) {
            pushCandidate(
              node,
              "HIGH",
              "negation",
              arg.text,
              `Drop boolean negation (${text} → ${arg.text.trim()})`,
              true,
            );
          }
        }
      }

      // 5. MEDIUM: Boolean literal return flip (`return true` <-> `return false`)
      if (spec.boolNodeTypes.has(node.type) && isDirectReturnBool(node, spec)) {
        const txt = node.text.trim();
        if (txt === spec.trueLiteral || txt === spec.falseLiteral) {
          const flipped =
            txt === spec.trueLiteral ? spec.falseLiteral : spec.trueLiteral;
          pushCandidate(
            node,
            "MEDIUM",
            "return-bool",
            flipped,
            `Flip boolean return (${txt} → ${flipped})`,
            true,
          );
        }
      }

      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        if (child) visit(child);
      }
    };

    visit(tree.rootNode);
  } finally {
    tree.delete();
  }

  candidates.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.line !== b.line) return a.line - b.line;
    return a.startIndex - b.startIndex;
  });

  return { mutants: candidates, ignoredLines };
}

/**
 * Convenience wrapper returning only the extracted mutants list.
 */
export async function extractMutantsFromSource(
  opts: ExtractMutantsOptions,
): Promise<Mutant[]> {
  const { mutants } = await extractMutantsWithStats(opts);
  return mutants;
}
