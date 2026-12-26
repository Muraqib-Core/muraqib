---
title: Secret detection
type: subsystem
created: 2026-12-23
updated: 2026-12-26
sources:
  - code: src/core/secret-detector.ts
  - code: src/core/secret-guard.ts
  - code: src/core/secret-named-keys.ts
  - code: src/core/secret-values.ts
  - code: src/core/remote-database.ts
  - code: src/utils/local-host.ts
  - code: tests/unit/core/secret-remote-database.spec.ts
  - code: tests/unit/core/secret-hidden-value.spec.ts
  - code: src/orchestrator/baseline.ts
  - code: tests/unit/core/secret-named-locale.spec.ts
verified_at: 24f6a4c
---

# Secret detection

`src/core/secret-detector.ts` holds the text rules; `SecretGuard` (see [[guards]]) applies them to staged lines or a whole project.

- Key names such as `cryptoKey` or `cookieSecret` accept shorter values than other secret-named keys (`src/core/secret-named-keys.ts`). Always a warning.
- A value that is only a variable (`isVariableReference` in `src/core/secret-values.ts`) is dropped.
- UI labels in translation files are dropped by `isUiLabelMatch`; see `tests/unit/core/secret-translations.spec.ts`. Token formats are unaffected.

- The password of a database on a public host is `critical` (`src/core/remote-database.ts`). The match stays a weak one (`blocking: false`) with `remoteDatabase: true`.

- An assigned value (a password, a URL credential, a webhook secret) is shown as `********` (`HIDDEN_VALUE`), without its length. Only tokens in a known format keep their first two and last three characters, which name their kind.

> ⚠️ The mask is part of the message, and so of the baseline fingerprint. `formerSecretEntries` (`src/orchestrator/baseline.ts`) accepts entries written with an older mask, by the hash of the line or by comparing the old mask with it. Changing the mask again needs the same care.

> ⚠️ Do not turn `remoteDatabase` into `blocking`. Only weak matches are dropped in comments, tests, examples and minified code; a blocking match there would be reported.

> ⚠️ Message and location stay the same as for the warning: they are the baseline fingerprint, so findings accepted as warnings stay accepted.

> ⚠️ A bare `$word` counts as a variable only when upper case or ending in a credential field name, so that a password starting with `$` stays reported.

> ⚠️ A hand-written key needs four or more words and 20 characters. Lower the limit and header names and storage keys such as `x-api-key` start to be reported.
