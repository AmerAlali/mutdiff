import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const execFileSyncMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    execFileSync: execFileSyncMock,
  };
});

import { detectAndPrepareRunner } from "../src/runners/detect.js";

const dirs: string[] = [];

function makePythonRepo(files: string[]): { repoRoot: string; pyFile: string } {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mutdiff-py-detect-"));
  dirs.push(repoRoot);
  fs.writeFileSync(path.join(repoRoot, "pyproject.toml"), "[project]\nname = 'demo'\n");
  const pyFile = path.join(repoRoot, "app.py");
  fs.writeFileSync(pyFile, "def add(a, b):\n    return a + b\n");
  for (const rel of files) {
    const full = path.join(repoRoot, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "");
  }
  return { repoRoot, pyFile };
}

afterEach(() => {
  execFileSyncMock.mockReset();
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("detectPythonRunner priority (#5)", () => {
  it("prefers local .venv pytest over uv.lock and poetry.lock", async () => {
    const venvRel = process.platform === "win32" ? ".venv/Scripts/pytest.exe" : ".venv/bin/pytest";
    const { repoRoot, pyFile } = makePythonRepo([venvRel, "uv.lock", "poetry.lock", "tests/test_app.py"]);

    const runner = await detectAndPrepareRunner({
      repoRoot,
      mutants: [{ absPath: pyFile, relPath: "app.py", language: "python" } as any],
    });

    expect(runner.name).toBe("pytest (.venv)");
    expect(runner.exec.cmd).toBe(path.join(repoRoot, venvRel));
    expect(runner.exec.args).toEqual(["-x", "-q", path.join("tests", "test_app.py")]);
  });

  it("selects uv run pytest when uv.lock exists and uv is on PATH", async () => {
    execFileSyncMock.mockImplementation((cmd: string) => {
      if (cmd === "uv") return Buffer.from("uv 0.5.0");
      throw new Error(`unexpected cmd ${cmd}`);
    });
    const { repoRoot, pyFile } = makePythonRepo(["uv.lock", "poetry.lock", "tests/test_app.py"]);

    const runner = await detectAndPrepareRunner({
      repoRoot,
      mutants: [{ absPath: pyFile, relPath: "app.py", language: "python" } as any],
    });

    expect(runner.name).toBe("uv run pytest");
    expect(runner.exec.cmd).toBe("uv");
    expect(runner.exec.args).toEqual(["run", "pytest", "-x", "-q", path.join("tests", "test_app.py")]);
  });

  it("falls back to poetry run pytest when uv is unavailable and poetry.lock exists", async () => {
    execFileSyncMock.mockImplementation((cmd: string) => {
      if (cmd === "poetry") return Buffer.from("Poetry 1.8.0");
      throw new Error(`missing ${cmd}`);
    });
    const { repoRoot, pyFile } = makePythonRepo(["uv.lock", "poetry.lock", "tests/test_app.py"]);

    const runner = await detectAndPrepareRunner({
      repoRoot,
      mutants: [{ absPath: pyFile, relPath: "app.py", language: "python" } as any],
    });

    expect(runner.name).toBe("poetry run pytest");
    expect(runner.exec.cmd).toBe("poetry");
    expect(runner.exec.args).toEqual(["run", "pytest", "-x", "-q", path.join("tests", "test_app.py")]);
  });
});
