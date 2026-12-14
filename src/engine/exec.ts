import { execFileSync, spawn } from "node:child_process";
import type { ExecCommand, ExecSpec } from "../runners/types.js";

export interface ExecResult {
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
  output: string;
}

const activeChildPids = new Set<number>();

function killProcessTree(pid: number): void {
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // Best-effort process tree kill
    }
    return;
  }
  try {
    // Negative PID kills the entire detached POSIX process group (including grandchildren!)
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Process already exited
    }
  }
}

/**
 * Terminate all currently running detached child process groups (called on parent SIGINT/SIGTERM).
 */
export function killAllActiveChildren(): void {
  for (const pid of [...activeChildPids]) {
    killProcessTree(pid);
    activeChildPids.delete(pid);
  }
}

function runSingleCommand(
  cmd: string,
  args: string[],
  cwd: string,
  shell: boolean,
  envOverrides: Record<string, string>,
  timeoutMs: number,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    const finish = (res: ExecResult) => {
      if (settled) return;
      settled = true;
      if (childPid !== undefined) activeChildPids.delete(childPid);
      resolve(res);
    };

    const detached = process.platform !== "win32";
    let child: ReturnType<typeof spawn>;
    let childPid: number | undefined;
    try {
      child = spawn(cmd, args, {
        cwd,
        shell,
        detached,
        env: { ...process.env, ...envOverrides },
        stdio: ["ignore", "pipe", "pipe"],
      });
      childPid = child.pid;
      if (childPid !== undefined) activeChildPids.add(childPid);
    } catch (err) {
      finish({
        exitCode: 1,
        timedOut: false,
        durationMs: Date.now() - start,
        output: String(err),
      });
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const MAX_CAPTURE = 32 * 1024;

    const onData = (buf: Buffer) => {
      if (totalBytes < MAX_CAPTURE) {
        chunks.push(buf);
        totalBytes += buf.length;
      }
    };

    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid !== undefined) {
        killProcessTree(child.pid);
      } else {
        child.kill("SIGKILL");
      }
      // Destroy stdio streams so orphaned grandchildren holding pipes cannot hang Node!
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish({
        exitCode: 124,
        timedOut: true,
        durationMs: Date.now() - start,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    }, timeoutMs);

    child.on("close", (code) => {
      clearTimeout(timer);
      finish({
        exitCode: code ?? 1,
        timedOut,
        durationMs: Date.now() - start,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      finish({
        exitCode: 1,
        timedOut: false,
        durationMs: Date.now() - start,
        output: String(err),
      });
    });
  });
}

export async function runCommandAsync(
  spec: ExecSpec,
  envOverrides: Record<string, string>,
  timeoutMs: number,
): Promise<ExecResult> {
  if (spec.chain && spec.chain.length > 0) {
    const start = Date.now();
    const outputs: string[] = [];
    for (const step of spec.chain as ExecCommand[]) {
      const remaining = Math.max(250, timeoutMs - (Date.now() - start));
      const res = await runSingleCommand(
        step.cmd,
        step.args,
        spec.cwd,
        false,
        envOverrides,
        remaining,
      );
      if (res.output) outputs.push(res.output);
      if (res.timedOut || res.exitCode !== 0) {
        return {
          exitCode: res.exitCode,
          timedOut: res.timedOut,
          durationMs: Date.now() - start,
          output: outputs.join("\n"),
        };
      }
    }
    return {
      exitCode: 0,
      timedOut: false,
      durationMs: Date.now() - start,
      output: outputs.join("\n"),
    };
  }

  return runSingleCommand(
    spec.cmd,
    spec.args,
    spec.cwd,
    spec.shell ?? false,
    envOverrides,
    timeoutMs,
  );
}

export async function runWorkerPool<T, R>(
  items: T[],
  concurrency: number,
  workerFn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await workerFn(items[idx]!, idx);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
