import { getLanguageById } from "../languages/registry.js";
import type { Mutant } from "../types.js";

/**
 * Find the end index of the real Go `package <name>` line, skipping leading `//` and `/* ... *\/` comments.
 */
function findGoPackageLineEnd(source: string): number {
  let i = 0;
  const n = source.length;
  while (i < n) {
    while (i < n && /\s/.test(source[i]!)) i++;
    if (source.startsWith("//", i)) {
      const nl = source.indexOf("\n", i);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    const rest = source.slice(i);
    const m = rest.match(/^package\s+[A-Za-z_][A-Za-z0-9_]*[^\n]*(?:\r?\n|$)/);
    if (m) {
      return i + m[0].length;
    }
    return -1;
  }
  return -1;
}

/**
 * Safely inject an aliased `__mutdiff_os "os"` import right after the real Go `package` clause.
 */
function ensureGoOsImport(source: string): string {
  if (/^\s*import\s+__mutdiff_os\s+"os"/m.test(source)) {
    return source;
  }
  const insertAt = findGoPackageLineEnd(source);
  if (insertAt === -1) return source;
  const prefix = source.slice(0, insertAt);
  const sep = prefix.endsWith("\n") ? "" : "\n";
  return `${prefix}${sep}import __mutdiff_os "os"\n${source.slice(insertAt)}`;
}

/**
 * Partition mutants into minimal non-overlapping schemata waves (greedy interval coloring).
 * This allows BOTH outer `if (amount >= 0)` guard-bypass AND inner `amount >= 0 -> amount > 0`
 * boundary mutations to execute via compile-once schemata without dropping inner mutants!
 */
export function partitionIntoSchemataWaves<T extends { mutant: Mutant }>(items: T[]): T[][] {
  const waves: T[][] = [];
  for (const item of items) {
    const m = item.mutant;
    let placed = false;
    for (const wave of waves) {
      const conflicts = wave.some(
        (existing) =>
          existing.mutant.absPath === m.absPath &&
          m.startIndex < existing.mutant.endIndex &&
          m.endIndex > existing.mutant.startIndex,
      );
      if (!conflicts) {
        wave.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      waves.push([item]);
    }
  }
  return waves;
}

/**
 * Apply non-overlapping mutants for a single file using compile-once Mutant Schemata.
 */
export function applySchemataToSource(source: string, mutants: Mutant[]): string {
  if (mutants.length === 0) return source;
  const spec = getLanguageById(mutants[0]!.language);
  if (!spec || !spec.supportsBooleanSchemata) {
    throw new Error(`Language ${mutants[0]!.language} does not support Mutant Schemata.`);
  }

  const ordered = [...mutants].sort((a, b) => b.startIndex - a.startIndex);
  let patched = source;

  for (const m of ordered) {
    const wrapped = spec.wrapBooleanSchema(m.id, m.mutatedCode, m.originalCode);
    patched =
      patched.slice(0, m.startIndex) + wrapped + patched.slice(m.endIndex);
  }

  if (spec.id === "go") {
    patched = ensureGoOsImport(patched);
  }

  return patched;
}

/**
 * Apply a SINGLE standalone mutant directly to source (used for `--no-schemata` or fallback).
 */
export function applySingleMutantToSource(source: string, mutant: Mutant): string {
  return (
    source.slice(0, mutant.startIndex) +
    mutant.mutatedCode +
    source.slice(mutant.endIndex)
  );
}

export function canUseSchemataForMutants(mutants: Mutant[]): boolean {
  if (mutants.length === 0) return false;
  return mutants.every((m) => {
    const spec = getLanguageById(m.language);
    return Boolean(spec && spec.supportsBooleanSchemata && m.isBooleanExpr);
  });
}
