import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { killAllActiveChildren } from "./exec.js";

/**
 * Atomic file backup manager that snapshots raw Buffers in memory AND on disk (OS temp dir)
 * so original source files are ALWAYS restored — even on exceptions, Ctrl+C (SIGINT),
 * SIGTERM, SIGHUP, or unexpected exit.
 */
export class AtomicBackupManager {
  private readonly backups = new Map<string, { buf: Buffer; diskCopy: string }>();
  private readonly cleanups: Array<() => void> = [];
  private readonly backupDir: string;
  private readonly onSigInt: () => void;
  private readonly onSigTerm: () => void;
  private readonly onSigHup: () => void;
  private readonly onExit: () => void;
  private registered = false;

  constructor() {
    this.backupDir = path.join(
      os.tmpdir(),
      `mutdiff-backups-${process.pid}-${crypto.randomBytes(4).toString("hex")}`,
    );
    this.onSigInt = () => {
      this.dispose();
      process.exit(130);
    };
    this.onSigTerm = () => {
      this.dispose();
      process.exit(143);
    };
    this.onSigHup = () => {
      this.dispose();
      process.exit(129);
    };
    this.onExit = () => {
      this.restoreAll();
    };
  }

  private ensureHandlers(): void {
    if (this.registered) return;
    this.registered = true;
    process.on("SIGINT", this.onSigInt);
    process.on("SIGTERM", this.onSigTerm);
    process.on("SIGHUP", this.onSigHup);
    process.on("exit", this.onExit);
  }

  registerCleanup(fn: () => void): void {
    this.ensureHandlers();
    this.cleanups.push(fn);
  }

  snapshot(absPath: string): Buffer {
    this.ensureHandlers();
    const existing = this.backups.get(absPath);
    if (existing) return existing.buf;

    const buf = fs.readFileSync(absPath);
    fs.mkdirSync(this.backupDir, { recursive: true });
    const key = crypto.createHash("sha256").update(absPath).digest("hex").slice(0, 16);
    const diskCopy = path.join(this.backupDir, `${key}.bak`);
    fs.writeFileSync(diskCopy, buf);
    this.backups.set(absPath, { buf, diskCopy });
    return buf;
  }

  write(absPath: string, newContent: string): void {
    this.snapshot(absPath);
    fs.writeFileSync(absPath, newContent, "utf8");
  }

  restoreFile(absPath: string): void {
    const entry = this.backups.get(absPath);
    if (!entry) return;
    try {
      fs.writeFileSync(absPath, entry.buf);
    } finally {
      try {
        if (fs.existsSync(entry.diskCopy)) fs.unlinkSync(entry.diskCopy);
      } catch {
        // Ignore temp cleanup failure
      }
      this.backups.delete(absPath);
    }
  }

  restoreAll(): void {
    for (const [absPath, entry] of this.backups.entries()) {
      try {
        fs.writeFileSync(absPath, entry.buf);
      } catch {
        // Best-effort restore
      }
      try {
        if (fs.existsSync(entry.diskCopy)) fs.unlinkSync(entry.diskCopy);
      } catch {
        // Ignore temp cleanup failure
      }
    }
    this.backups.clear();
    try {
      if (fs.existsSync(this.backupDir)) {
        fs.rmSync(this.backupDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore temp dir cleanup failure
    }
  }

  dispose(): void {
    killAllActiveChildren();
    this.restoreAll();
    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop()!;
      try {
        fn();
      } catch {
        // Best-effort cleanup
      }
    }
    if (this.registered) {
      process.off("SIGINT", this.onSigInt);
      process.off("SIGTERM", this.onSigTerm);
      process.off("SIGHUP", this.onSigHup);
      process.off("exit", this.onExit);
      this.registered = false;
    }
  }
}
