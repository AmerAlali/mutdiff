import fs from "node:fs";
import path from "node:path";

const TEST_FILE_PATTERNS = [
  /(^|\/)(__tests__|tests?|spec|e2e)\//i,
  /\.(test|spec)\.[jt]sx?$/i,
  /\.(test|spec)\.[mc]?[jt]s$/i,
  /_test\.(go|ts)$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /_test\.py$/i,
  /Test\.(java|kt|cs|php|swift)$/i,
  /_spec\.rb$/i,
  /_test\.rb$/i,
  /\.Tests?\.cs$/i,
];

export function isTestFile(relPosixPath: string): boolean {
  return TEST_FILE_PATTERNS.some((re) => re.test(relPosixPath));
}

const EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".jsx",
  ".mjs",
  ".py",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".java",
  ".kt",
  ".cs",
];

function tryResolveLocalFile(baseDir: string, spec: string): string | null {
  const clean = spec.replace(/\.(js|mjs|cjs)$/, "");
  const candidates = [
    path.resolve(baseDir, spec),
    path.resolve(baseDir, clean),
    ...EXTENSIONS.map((ext) => path.resolve(baseDir, `${clean}${ext}`)),
    ...EXTENSIONS.map((ext) => path.resolve(baseDir, clean, `index${ext}`)),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/**
 * Given changed test files (when a PR only edited tests, e.g. weakening assertions),
 * resolve the corresponding source files imported or mirrored by those tests.
 */
export function resolveSourcesFromChangedTests(
  repoRoot: string,
  testFiles: string[],
): string[] {
  const found = new Set<string>();

  for (const relTest of testFiles) {
    const absTest = path.join(repoRoot, relTest);
    if (!fs.existsSync(absTest)) continue;
    const dir = path.dirname(absTest);
    const content = fs.readFileSync(absTest, "utf8");

    // 1. JS/TS relative imports & requires
    const importRegex = /(?:from\s+["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\))/g;
    let m: RegExpExecArray | null;
    while ((m = importRegex.exec(content)) !== null) {
      const spec = m[1] || m[2];
      if (!spec || !spec.startsWith(".")) continue;
      const resolved = tryResolveLocalFile(dir, spec);
      if (resolved) {
        const rel = path.relative(repoRoot, resolved).replace(/\\/g, "/");
        if (!isTestFile(rel) && !rel.startsWith("..")) found.add(rel);
      }
    }

    // 2. Go: foo_test.go -> foo.go in same directory
    if (relTest.endsWith("_test.go")) {
      const sibling = absTest.replace(/_test\.go$/, ".go");
      if (fs.existsSync(sibling)) {
        found.add(path.relative(repoRoot, sibling).replace(/\\/g, "/"));
      }
    }

    // 3. Python: test_foo.py / foo_test.py -> from pkg.foo import ... or sibling foo.py
    if (relTest.endsWith(".py")) {
      const baseName = path.basename(relTest).replace(/^test_/, "").replace(/_test\.py$/, ".py");
      const pyCandidates = [
        path.join(dir, baseName),
        path.join(path.dirname(dir), baseName),
        path.join(repoRoot, "src", baseName),
      ];
      for (const c of pyCandidates) {
        if (fs.existsSync(c) && fs.statSync(c).isFile()) {
          const rel = path.relative(repoRoot, c).replace(/\\/g, "/");
          if (!isTestFile(rel)) found.add(rel);
        }
      }
    }

    // 4. Ruby: spec/foo_spec.rb -> lib/foo.rb
    if (relTest.endsWith("_spec.rb")) {
      const candidate = relTest.replace(/^spec\//, "lib/").replace(/_spec\.rb$/, ".rb");
      if (fs.existsSync(path.join(repoRoot, candidate))) {
        found.add(candidate);
      }
    }
  }

  return [...found];
}
