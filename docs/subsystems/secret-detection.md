---
title: Secret detection
type: subsystem
created: 2026-12-23
updated: 2026-12-23
sources:
  - code: src/core/secret-detector.ts
  - code: src/core/secret-guard.ts
  - code: src/core/secret-named-keys.ts
  - code: src/core/secret-locale.ts
  - code: src/core/secret-values.ts
  - code: tests/unit/core/secret-named-locale.spec.ts
verified_at: c3d53d7
---

# Secret detection

`src/core/secret-detector.ts` holds the text rules; `SecretGuard` (see [[guards]]) applies them to staged lines or a whole project.

- Key names such as `cryptoKey` or `cookieSecret` accept shorter values than other secret-named keys (`src/core/secret-named-keys.ts`). Always a warning.
- A value that is only a variable (`isVariableReference` in `src/core/secret-values.ts`) is dropped.
- In translation files, recognised by path (`src/core/secret-locale.ts`), a `password` key with UI text is dropped. Token formats are unaffected.

> ⚠️ A bare `$word` counts as a variable only when upper case or ending in a credential field name, so that a password starting with `$` stays reported.

> ⚠️ A hand-written key needs four or more words and 20 characters. Lower the limit and header names and storage keys such as `x-api-key` start to be reported.

> ⚠️ In a translation file a real password with no digit, with whitespace or with non-ASCII letters is not reported.
