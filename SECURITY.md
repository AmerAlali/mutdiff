# Security Policy

## How `mutdiff` Protects Your Repository

- **100% Local & Offline:** `mutdiff` makes zero network calls and collects zero telemetry.
- **Atomic File Restoration:** Before injecting any mutation, `mutdiff` snapshots original files as raw `Buffer`s in RAM and copies them to an OS temp backup directory, restoring them automatically on completion, exceptions, `SIGINT`, `SIGTERM`, `SIGHUP`, and process exit.
- **No Shell Injection:** Auto-detected test runners and compiled test binaries execute with `shell: false`. Git refs are validated to reject leading `-` flag injection.

## Reporting a Vulnerability

If you discover a security issue (e.g., command injection, path traversal, or file-restoration failure), please report it privately via GitHub Security Advisories on [`AmerAlali/mutdiff`](https://github.com/AmerAlali/mutdiff/security/advisories) rather than opening a public issue.
