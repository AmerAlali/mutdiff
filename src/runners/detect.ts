import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PreparedTestRun, RunnerDetectContext } from "./types.js";

const IS_WIN = process.platform === "win32";

function findNearestFileUp(startDir: string, stopDir: string, filename: string): string | null {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopDir);
  while (true) {
    const candidate = path.join(cur, filename);
    if (fs.existsSync(candidate)) return candidate;
    if (cur === stop || path.dirname(cur) === cur) break;
    cur = path.dirname(cur);
  }
  return null;
}

function findNearestBin(startDir: string, stopDir: string, binName: string): string | null {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopDir);
  const exeName = IS_WIN ? `${binName}.cmd` : binName;
  while (true) {
    const candidate = path.join(cur, "node_modules", ".bin", exeName);
    if (fs.existsSync(candidate)) return candidate;
    if (cur === stop || path.dirname(cur) === cur) break;
    cur = path.dirname(cur);
  }
  return null;
}

function hasConfigFile(dir: string, prefixes: string[]): boolean {
  try {
    const entries = fs.readdirSync(dir);
    return entries.some((name) => prefixes.some((p) => name.startsWith(p)));
  } catch {
    return false;
  }
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function detectJsPackageManager(pkgDir: string, repoRoot: string): "pnpm" | "bun" | "yarn" | "npm" {
  if (findNearestFileUp(pkgDir, repoRoot, "pnpm-lock.yaml")) return "pnpm";
  if (
    findNearestFileUp(pkgDir, repoRoot, "bun.lockb") ||
    findNearestFileUp(pkgDir, repoRoot, "bun.lock")
  ) {
    return "bun";
  }
  if (findNearestFileUp(pkgDir, repoRoot, "yarn.lock")) return "yarn";
  return "npm";
}

function detectDenoRunner(ctx: RunnerDetectContext, cwd: string): PreparedTestRun | null {
  try {
    execFileSync("deno", ["--version"], { cwd, stdio: "ignore" });
  } catch {
    return null;
  }

  const targets = new Set<string>();
  for (const source of new Set(ctx.mutants.map((m) => m.absPath))) {
    const stem = path.join(path.dirname(source), path.parse(source).name);
    const siblings = [stem + "_test.ts", stem + ".test.ts"].filter(
      (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile(),
    );
    if (!siblings.length) {
      targets.clear();
      break;
    }
    for (const sibling of siblings) targets.add(sibling);
  }

  return {
    name: "deno test",
    exec: { cmd: "deno", args: ["test", "--fail-fast", ...targets], cwd },
    // Deno tests cannot read the schemata selector without an env permission.
    supportsSchemata: false,
    cacheKey: JSON.stringify(["deno", cwd, ...targets]),
    supportsParallel: false,
  };
}

function detectJsRunner(ctx: RunnerDetectContext): PreparedTestRun | null {
  const firstMutant = ctx.mutants[0];
  if (!firstMutant) return null;
  const startDir = ctx.customCwd ? path.resolve(ctx.customCwd) : path.dirname(firstMutant.absPath);
  const pkgPath = findNearestFileUp(startDir, ctx.repoRoot, "package.json");
  const pkgDir = pkgPath ? path.dirname(pkgPath) : ctx.repoRoot;
  const denoDir = findNearestAnyFileUp(startDir, ctx.repoRoot, ["deno.json", "deno.jsonc"]);

  // A nested Deno workspace can live inside an unrelated npm package.
  if (pkgPath && denoDir && denoDir.startsWith(pkgDir + path.sep)) {
    return detectDenoRunner(ctx, denoDir) ?? detectJsPackageRunner(ctx, pkgPath);
  }
  const js = pkgPath ? detectJsPackageRunner(ctx, pkgPath) : null;
  return js ?? (denoDir ? detectDenoRunner(ctx, denoDir) : null);
}

function detectJsPackageRunner(ctx: RunnerDetectContext, pkgPath: string): PreparedTestRun | null {
  const pkgDir = path.dirname(pkgPath);
  const pkg = readJsonSafe(pkgPath);
  if (!pkg) return null;

  const deps = {
    ...(typeof pkg.dependencies === "object" && pkg.dependencies
      ? (pkg.dependencies as Record<string, string>)
      : {}),
    ...(typeof pkg.devDependencies === "object" && pkg.devDependencies
      ? (pkg.devDependencies as Record<string, string>)
      : {}),
  };
  const scripts =
    typeof pkg.scripts === "object" && pkg.scripts ? (pkg.scripts as Record<string, string>) : {};
  const testScript = scripts.test ?? "";
  const pm = detectJsPackageManager(pkgDir, ctx.repoRoot);

  const mutatedRelToPkg = [...new Set(ctx.mutants.map((m) => path.relative(pkgDir, m.absPath)))];

  // Only select Vitest when THIS package explicitly uses it (never let a hoisted root binary hijack Jest/node:test!)
  const usesVitest =
    "vitest" in deps ||
    /\bvitest\b/.test(testScript) ||
    hasConfigFile(pkgDir, ["vitest.config."]);

  if (usesVitest) {
    const vitestBin = findNearestBin(pkgDir, ctx.repoRoot, "vitest");
    const execCmd = vitestBin ?? (pm === "pnpm" ? "pnpm" : pm === "bun" ? "bunx" : "npx");
    const baseArgs = vitestBin
      ? []
      : pm === "pnpm"
        ? ["exec", "vitest"]
        : pm === "bun"
          ? ["vitest"]
          : ["--no-install", "vitest"];
    const args = [...baseArgs, "related", "--run", "--bail=1", "--passWithNoTests", ...mutatedRelToPkg];
    return {
      name: "vitest (related)",
      exec: { cmd: execCmd, args, cwd: pkgDir },
      cacheKey: `vitest:${pkgDir}:${mutatedRelToPkg.join(",")}`,
      supportsParallel: true,
    };
  }

  // Bun test
  if (/\bbun\s+test\b/.test(testScript)) {
    return {
      name: "bun test",
      exec: { cmd: "bun", args: ["test", "--bail"], cwd: pkgDir },
      cacheKey: `bun-test:${pkgDir}`,
      supportsParallel: true,
    };
  }

  // Only select Jest when THIS package explicitly uses it
  const usesJest =
    "jest" in deps ||
    /\bjest\b/.test(testScript) ||
    "jest" in pkg ||
    hasConfigFile(pkgDir, ["jest.config."]);

  if (usesJest) {
    const jestBin = findNearestBin(pkgDir, ctx.repoRoot, "jest");
    const execCmd = jestBin ?? (pm === "pnpm" ? "pnpm" : "npx");
    const baseArgs = jestBin
      ? []
      : pm === "pnpm"
        ? ["exec", "jest"]
        : ["--no-install", "jest"];
    const args = [...baseArgs, "--findRelatedTests", "--bail", "--passWithNoTests", ...mutatedRelToPkg];
    return {
      name: "jest (related)",
      exec: { cmd: execCmd, args, cwd: pkgDir },
      cacheKey: `jest:${pkgDir}:${mutatedRelToPkg.join(",")}`,
      supportsParallel: true,
    };
  }

  // Neither Mocha nor AVA accepts source files as a related-test filter.
  for (const [name, config, flag] of [
    ["mocha", ".mocharc.", "--bail"],
    ["ava", "ava.config.", "--fail-fast"],
  ] as const) {
    if (!(name in deps) && !hasConfigFile(pkgDir, [config])) continue;

    const bin = findNearestBin(pkgDir, ctx.repoRoot, name);
    let cmd = bin ?? (pm === "pnpm" ? "pnpm" : "npx");
    const args = bin ? [] : [pm === "pnpm" ? "exec" : "--no-install", name];
    if (bin && IS_WIN) {
      // A .cmd shim cannot be spawned with shell:false. Run its JS entry with Node.
      const dir = path.resolve(path.dirname(bin), "..", name);
      const bins = readJsonSafe(path.join(dir, "package.json"))?.bin;
      const entry = typeof bins === "string" ? bins : (bins as Record<string, unknown> | undefined)?.[name];
      if (typeof entry !== "string") continue;
      cmd = process.execPath;
      args.push(path.resolve(dir, entry));
    }
    return {
      name,
      exec: { cmd, args: [...args, flag], cwd: pkgDir },
      cacheKey: `${name}:${pkgDir}:${flag}`,
      supportsParallel: true,
    };
  }

  // Node / tsx --test / custom package.json test script
  if (testScript) {
    return {
      name: `${pm} test (${path.relative(ctx.repoRoot, pkgDir) || "."})`,
      exec: { cmd: pm, args: ["test"], cwd: pkgDir },
      cacheKey: `pkg-test:${pkgDir}:${testScript}`,
      supportsParallel: true,
    };
  }

  return null;
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectGoRunner(ctx: RunnerDetectContext): PreparedTestRun | null {
  const firstMutant = ctx.mutants[0];
  if (!firstMutant) return null;
  const goModPath = findNearestFileUp(path.dirname(firstMutant.absPath), ctx.repoRoot, "go.mod");
  if (!goModPath) return null;

  const modRoot = path.dirname(goModPath);
  const pkgDirs = [...new Set(ctx.mutants.map((m) => path.dirname(m.absPath)))];

  if (pkgDirs.length === 1) {
    const pkgDir = pkgDirs[0]!;
    const relPkg = `./${path.relative(modRoot, pkgDir).replace(/\\/g, "/")}`;
    const rand = crypto.randomBytes(4).toString("hex");
    const binPath = path.join(
      os.tmpdir(),
      `mutdiff-go-${process.pid}-${rand}${IS_WIN ? ".exe" : ".test"}`,
    );

    execFileSync("go", ["test", "-c", "-o", binPath, relPkg], {
      cwd: modRoot,
      stdio: "pipe",
    });

    // If package has no *_test.go files, `go test -c` exits 0 without writing binPath!
    if (!fs.existsSync(binPath)) {
      return {
        name: `go test (module fallback for ${relPkg})`,
        exec: { cmd: "go", args: ["test", "-failfast", "-short", "./..."], cwd: modRoot },
        cacheKey: `go-mod-fallback:${modRoot}`,
        supportsParallel: true,
      };
    }

    // Target sibling `<stem>_test.go` test functions ONLY if every mutated file has a sibling test file
    // AND no build tags exclude them (we also validate in baseline that tests actually ran!)
    const testFuncNames = new Set<string>();
    const mutatedGoFiles = [...new Set(ctx.mutants.map((m) => m.absPath))];
    let allHaveSiblingTests = mutatedGoFiles.length > 0;
    for (const goFile of mutatedGoFiles) {
      const sibling = goFile.replace(/\.go$/, "_test.go");
      if (!fs.existsSync(sibling)) {
        allHaveSiblingTests = false;
        break;
      }
      const src = fs.readFileSync(sibling, "utf8");
      if (/^\s*\/\/go:build\b|^\s*\/\/\s*\+build\b/m.test(src)) {
        allHaveSiblingTests = false;
        break;
      }
      const re = /^func\s+(Test[A-Za-z0-9_]+)\s*\(/gm;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src)) !== null) {
        if (m[1]) testFuncNames.add(m[1]);
      }
    }

    const args = ["-test.failfast", "-test.short"];
    let runLabel = relPkg;
    let verifySurvivorExec: PreparedTestRun["verifySurvivorExec"];
    if (allHaveSiblingTests && testFuncNames.size > 0) {
      const regex = `^(${[...testFuncNames].map(escapeRegexLiteral).join("|")})$`;
      args.push("-test.run", regex);
      runLabel = `${relPkg} (${testFuncNames.size} targeted tests)`;
      // Re-verify any surviving mutant against the FULL compiled package binary -> zero false survivors!
      verifySurvivorExec = {
        cmd: binPath,
        args: ["-test.failfast", "-test.short"],
        cwd: pkgDir,
      };
    }

    return {
      name: `go test -c (compile-once ${runLabel})`,
      exec: { cmd: binPath, args, cwd: pkgDir },
      verifySurvivorExec,
      cacheKey: `go-compiled:${relPkg}:${args.join(" ")}`,
      supportsParallel: true,
      cleanup: () => {
        if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
      },
    };
  }

  const relPkgs = pkgDirs.map((d) => `./${path.relative(modRoot, d).replace(/\\/g, "/")}`);
  return {
    name: `go test (${relPkgs.length} pkgs)`,
    exec: { cmd: "go", args: ["test", "-failfast", "-short", ...relPkgs], cwd: modRoot },
    cacheKey: `go-test:${relPkgs.join(",")}`,
    supportsParallel: true,
  };
}

function findNearestAnyFileUp(startDir: string, stopDir: string, filenames: string[]): string | null {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopDir);
  while (true) {
    for (const f of filenames) {
      if (fs.existsSync(path.join(cur, f))) return cur;
    }
    if (cur === stop || path.dirname(cur) === cur) break;
    cur = path.dirname(cur);
  }
  return null;
}

function detectPythonRunner(ctx: RunnerDetectContext): PreparedTestRun | null {
  const firstDir = ctx.mutants[0] ? path.dirname(ctx.mutants[0].absPath) : ctx.repoRoot;
  const cwd = ctx.customCwd
    ? path.resolve(ctx.customCwd)
    : (findNearestAnyFileUp(firstDir, ctx.repoRoot, ["pyproject.toml", "pytest.ini", "setup.py"]) ?? ctx.repoRoot);
  const venvRel = IS_WIN ? "Scripts/pytest.exe" : "bin/pytest";
  const venvPytest = [
    path.join(cwd, ".venv", venvRel),
    path.join(cwd, "venv", venvRel),
    path.join(ctx.repoRoot, ".venv", venvRel),
  ].find((p) => fs.existsSync(p));

  // Only restrict pytest to stem-matched files if EVERY mutated Python file has a match
  // (avoids skipping tests for files covered only by integration/shared test modules!)
  const mutatedPyFiles = [...new Set(ctx.mutants.map((m) => m.absPath))];
  const matchedTests = new Set<string>();
  let allMatched = mutatedPyFiles.length > 0;
  for (const pyFile of mutatedPyFiles) {
    const stem = path.basename(pyFile, ".py");
    const candidates = [
      path.join(path.dirname(pyFile), `test_${stem}.py`),
      path.join(cwd, "tests", `test_${stem}.py`),
      path.join(cwd, "test", `test_${stem}.py`),
    ];
    let fileMatched = false;
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        matchedTests.add(path.relative(cwd, c));
        fileMatched = true;
      }
    }
    if (!fileMatched) allMatched = false;
  }

  const targetArgs = allMatched && matchedTests.size > 0 ? [...matchedTests] : [];

  if (venvPytest) {
    return {
      name: "pytest (.venv)",
      exec: { cmd: venvPytest, args: ["-x", "-q", ...targetArgs], cwd },
      cacheKey: `pytest:${cwd}:${targetArgs.join(",")}`,
      supportsParallel: true,
    };
  }

  if (findNearestFileUp(cwd, ctx.repoRoot, "uv.lock")) {
    try {
      execFileSync("uv", ["--version"], { stdio: "ignore" });
      return {
        name: "uv run pytest",
        exec: { cmd: "uv", args: ["run", "pytest", "-x", "-q", ...targetArgs], cwd },
        cacheKey: `uv-pytest:${cwd}:${targetArgs.join(",")}`,
        supportsParallel: true,
      };
    } catch {
      // uv not available on PATH; fall through
    }
  }

  if (findNearestFileUp(cwd, ctx.repoRoot, "poetry.lock")) {
    try {
      execFileSync("poetry", ["--version"], { stdio: "ignore" });
      return {
        name: "poetry run pytest",
        exec: { cmd: "poetry", args: ["run", "pytest", "-x", "-q", ...targetArgs], cwd },
        cacheKey: `poetry-pytest:${cwd}:${targetArgs.join(",")}`,
        supportsParallel: true,
      };
    } catch {
      // poetry not available on PATH; fall through
    }
  }

  try {
    execFileSync("pytest", ["--version"], { stdio: "ignore" });
    return {
      name: "pytest",
      exec: { cmd: "pytest", args: ["-x", "-q", ...targetArgs], cwd },
      cacheKey: `pytest:${cwd}:${targetArgs.join(",")}`,
      supportsParallel: true,
    };
  } catch {
    return {
      name: "python3 unittest",
      exec: { cmd: IS_WIN ? "python" : "python3", args: ["-m", "unittest", "discover", "-f"], cwd },
      cacheKey: `unittest:${cwd}`,
      supportsParallel: true,
    };
  }
}

function detectRustRunner(ctx: RunnerDetectContext): PreparedTestRun | null {
  const firstMutant = ctx.mutants[0];
  if (!firstMutant) return null;
  const cargoToml = findNearestFileUp(path.dirname(firstMutant.absPath), ctx.repoRoot, "Cargo.toml");
  if (!cargoToml) return null;
  const crateDir = path.dirname(cargoToml);

  const jsonOut = execFileSync("cargo", ["test", "--no-run", "--message-format=json"], {
    cwd: crateDir,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const executables: string[] = [];
  for (const line of jsonOut.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const msg = JSON.parse(line) as {
        reason?: string;
        executable?: string | null;
        profile?: { test?: boolean };
      };
      if (msg.reason === "compiler-artifact" && msg.profile?.test && msg.executable) {
        executables.push(msg.executable);
      }
    } catch {
      // Ignore non-JSON lines
    }
  }

  if (executables.length === 1) {
    return {
      name: "cargo test (compile-once binary)",
      exec: { cmd: executables[0]!, args: ["--quiet"], cwd: crateDir },
      cacheKey: `cargo-bin:${crateDir}`,
      supportsParallel: true,
    };
  }

  if (executables.length > 1) {
    // Use `chain` (shell: false) instead of shell string concatenation -> zero command injection!
    return {
      name: `cargo test (compile-once, ${executables.length} test bins)`,
      exec: {
        cmd: executables[0]!,
        args: ["--quiet"],
        cwd: crateDir,
        chain: executables.map((exe) => ({ cmd: exe, args: ["--quiet"] })),
      },
      cacheKey: `cargo-bins:${crateDir}:${executables.length}`,
      supportsParallel: true,
    };
  }

  return {
    name: "cargo test (precompiled)",
    exec: { cmd: "cargo", args: ["test", "--", "--test-threads=1"], cwd: crateDir },
    cacheKey: `cargo:${crateDir}`,
    supportsParallel: false,
  };
}

function detectOtherRunners(ctx: RunnerDetectContext): PreparedTestRun | null {
  const firstMutant = ctx.mutants[0];
  if (!firstMutant) return null;
  const firstDir = path.dirname(firstMutant.absPath);
  const lang = firstMutant.language;
  const manifestMap: Record<string, string[]> = {
    java: ["gradlew", "gradlew.bat", "pom.xml", "build.gradle", "build.gradle.kts"],
    kotlin: ["gradlew", "gradlew.bat", "pom.xml", "build.gradle", "build.gradle.kts"],
    ruby: ["Gemfile", "Rakefile"],
    php: ["composer.json", "phpunit.xml"],
    swift: ["Package.swift"],
  };
  const cwd = ctx.customCwd
    ? path.resolve(ctx.customCwd)
    : (findNearestAnyFileUp(firstDir, ctx.repoRoot, manifestMap[lang] ?? []) ?? ctx.repoRoot);

  if (lang === "java" || lang === "kotlin") {
    const gradlew = IS_WIN ? "gradlew.bat" : "gradlew";
    if (fs.existsSync(path.join(cwd, gradlew))) {
      return {
        name: "gradle test",
        exec: { cmd: path.join(cwd, gradlew), args: ["test", "--fail-fast"], cwd },
        cacheKey: `gradle:${cwd}`,
        supportsParallel: false,
      };
    }
    if (fs.existsSync(path.join(cwd, "pom.xml"))) {
      return {
        name: "maven test",
        exec: { cmd: IS_WIN ? "mvn.cmd" : "mvn", args: ["test", "-q"], cwd },
        cacheKey: `maven:${cwd}`,
        supportsParallel: false,
      };
    }
  }

  if (lang === "ruby") {
    if (fs.existsSync(path.join(cwd, "spec"))) {
      return {
        name: "rspec",
        exec: { cmd: "bundle", args: ["exec", "rspec", "--fail-fast"], cwd },
        cacheKey: `rspec:${cwd}`,
        supportsParallel: true,
      };
    }
    if (fs.existsSync(path.join(cwd, "test"))) {
      return {
        name: "ruby minitest",
        exec: {
          cmd: "ruby",
          args: [
            "-Ilib:test",
            "-e",
            'files = Dir.glob("test/**/*_test.rb") + Dir.glob("test/**/test_*.rb"); abort("No Ruby test files found in test/") if files.empty?; files.uniq.each { |f| require File.expand_path(f) }',
          ],
          cwd,
        },
        cacheKey: `minitest:${cwd}`,
        supportsParallel: true,
      };
    }
  }

  if (lang === "php") {
    const phpunit = path.join(cwd, "vendor", "bin", IS_WIN ? "phpunit.bat" : "phpunit");
    if (fs.existsSync(phpunit)) {
      return {
        name: "phpunit",
        exec: { cmd: phpunit, args: ["--stop-on-failure"], cwd },
        cacheKey: `phpunit:${cwd}`,
        supportsParallel: true,
      };
    }
  }

  if (lang === "csharp") {
    return {
      name: "dotnet test",
      exec: { cmd: "dotnet", args: ["test", "--nologo", "--verbosity", "quiet"], cwd },
      cacheKey: `dotnet:${cwd}`,
      supportsParallel: false,
    };
  }

  if (lang === "swift") {
    return {
      name: "swift test",
      exec: { cmd: "swift", args: ["test"], cwd },
      cacheKey: `swift:${cwd}`,
      supportsParallel: false,
    };
  }

  return null;
}

/**
 * Resolve the optimal test runner for the detected language(s) and workspace structure.
 */
export async function detectAndPrepareRunner(
  ctx: RunnerDetectContext,
): Promise<PreparedTestRun> {
  if (ctx.customCmd) {
    const cwd = ctx.customCwd ? path.resolve(ctx.customCwd) : ctx.repoRoot;
    return {
      name: `custom (${ctx.customCmd})`,
      exec: { cmd: ctx.customCmd, args: [], cwd, shell: true },
      cacheKey: `custom:${cwd}:${ctx.customCmd}`,
      supportsParallel: true,
    };
  }

  const primaryLang = ctx.mutants[0]?.language;

  if (
    primaryLang === "typescript" ||
    primaryLang === "tsx" ||
    primaryLang === "javascript"
  ) {
    const js = detectJsRunner(ctx);
    if (js) return js;
  }

  if (primaryLang === "go") {
    const go = detectGoRunner(ctx);
    if (go) return go;
  }

  if (primaryLang === "python") {
    const py = detectPythonRunner(ctx);
    if (py) return py;
  }

  if (primaryLang === "rust") {
    const rs = detectRustRunner(ctx);
    if (rs) return rs;
  }

  const other = detectOtherRunners(ctx);
  if (other) return other;

  throw new Error(
    `Could not auto-detect a test runner for ${primaryLang ?? "this repository"}. ` +
      `Pass one explicitly with --test-cmd "<your test command>".`,
  );
}
