# audit-quality fixtures

Small projects that reproduce the problems found in a real test of `@muraqib/core` 1.4.3 (a React + Vite frontend and an Express backend). Each folder is one item; run Muraqib on it and compare with the CHANGELOG entry.

| Folder | Item | Run |
|---|---|---|
| `fake-gemini.mjs`, `gemini-404/` | Gemini model fallback and the visible warning | `node fake-gemini.mjs 8787 gemini-flash-latest &` then `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8787 NO_PROXY=127.0.0.1 GEMINI_API_KEY=fake npx tsx gemini-404/advisory.mts` (no real Gemini call: a local fake answers 404 for every model but the one you list) |
| `test-context/` | `e2e/` and seed paths are test context; nginx-unprivileged has no IM-03; score cap | `muraqib audit -p examples/audit-quality/test-context --report` (add `--docker` for the image) |
| `engines/` | `engines.node` suggestion is derived (`vite-app`) or labelled a default (`plain-app`) | `muraqib audit -p examples/audit-quality/engines/vite-app --modules config` |
| `effect-advice/` | `void fetchUsers()` advice in a `.ts` effect callback | `muraqib audit -p examples/audit-quality/effect-advice --modules async --json` |
| `web-images/` | IM-03 advice for nginx and httpd | `muraqib audit -p examples/audit-quality/web-images --docker --modules docker` |
| `info-flood/` | module status, grouped info findings, `--all`, severity key | `muraqib audit -p examples/audit-quality/info-flood` (then with `--all`) |

The ASCII fallback is checked with `MURAQIB_ASCII=1 muraqib audit ... | cat`. The Windows launcher (`npm.cmd`) cannot be reproduced here: it is covered by unit tests that pass `platform = "win32"`.
