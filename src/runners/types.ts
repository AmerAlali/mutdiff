import type { Mutant } from "../types.js";

export interface ExecCommand {
  cmd: string;
  args: string[];
}

export interface ExecSpec {
  cmd: string;
  args: string[];
  cwd: string;
  /** Optional shell string when executing user-provided `--test-cmd` */
  shell?: boolean;
  /** Optional sequence of commands to run with `shell: false` (stops on first failure) */
  chain?: ExecCommand[];
}

export interface PreparedTestRun {
  /** Human-readable name shown in the report, e.g. "vitest (related)" or "go test -c (compile-once)" */
  name: string;
  /** Command to run baseline & each mutant (with `__MUTDIFF_ID` set in env) */
  exec: ExecSpec;
  /** Optional broader fallback command used ONLY to re-verify surviving mutants (eliminates false survivors from narrow targeting!) */
  verifySurvivorExec?: ExecSpec;
  /** Key included in cache hash so switching test commands invalidates cache */
  cacheKey: string;
  /** Set false when the runtime cannot evaluate the language's mutation selector. */
  supportsSchemata?: boolean;
  /** Whether this runner safely supports parallel execution of mutants under Mutant Schemata */
  supportsParallel: boolean;
  /** Cleanup any temporary compiled binaries (e.g. `go test -c` output) */
  cleanup?: () => void;
}

export interface RunnerDetectContext {
  repoRoot: string;
  mutants: Mutant[];
  changedTestFiles: string[];
  customCmd?: string;
  customCwd?: string;
}

export interface TestRunnerPlugin {
  id: string;
  detectAndPrepare(ctx: RunnerDetectContext): Promise<PreparedTestRun | null>;
}
