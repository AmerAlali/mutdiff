import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Compiler-backed E2E tests (go test -c, cargo test, clang++) can exceed 5s on cold CI runners.
    testTimeout: 30_000,
  },
});
