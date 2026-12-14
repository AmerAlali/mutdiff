---
name: Add Language Support
about: Add Tree-sitter WASM language support to mutdiff (~40 lines of TypeScript)
labels: good first issue, enhancement
---

## Language to Add
- Language name & file extensions:
- Bundled grammar in `node_modules/tree-sitter-wasms/out/tree-sitter-<name>.wasm`? (Yes/No)

## Implementation Checklist
- [ ] Add language ID to `SupportedLanguageId` in `src/types.ts`
- [ ] Add `LanguageSpec` entry in `src/languages/registry.ts`
- [ ] Add AST + zero-ERROR schemata syntax round-trip test in `test/ast-mutators.test.ts`
- [ ] (Optional) Add runner auto-detection in `src/runners/detect.ts`
- [ ] Verify `npm run prepublishOnly` passes
