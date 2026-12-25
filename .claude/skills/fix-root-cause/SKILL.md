---
name: fix-root-cause
description: Use when fixing any bug, false positive or review finding in Muraqib, so that every instance of the same mistake is fixed at once.
---

# Fix the class, not the instance

1. **Reproduce** with a failing test.
2. **Name the class** in one sentence ("a path from the audited project is followed through a
   symlink"), not the symptom.
3. **Find the siblings**: grep `src/`, `extension/src/`, `bin/`, `scripts/` and `action.yml`
   for the same pattern. List them before editing.
4. **Test the variants** that apply: `.ts .tsx .js .jsx .mjs .cjs .mts .cts`; CRLF and BOM;
   Windows paths; monorepo; npm, pnpm and yarn locks; offline; each output format.
5. **Test both directions**: the bad case is reported, and the nearest good case is not.
6. **Fix in the shared helper** when two callers have the same code.
7. **Verify**: `npm run type-check && npm run build && npm run lint && npm test && npm run precision`.
   A changed baseline or golden file must be explained, never just regenerated.
8. **Report** the class, the places fixed, and any place left alone with the reason.
