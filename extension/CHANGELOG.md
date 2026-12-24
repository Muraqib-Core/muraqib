# Changelog

## 1.8.0

The version now follows the Muraqib engine it ships with.

- The bundled engine is updated to Muraqib 1.8.0 plus the changes on `main` since: more security rules (NoSQL injection, SSRF, open redirect, XSS, password handling), and SQL, `eval` and shell built from request input are now errors, so a project that passed before can fail.
- The report says what the audit did not cover: issues hidden by `.muraqibignore`, files that could not be analysed, and file types a module does not read.
- New setting `muraqib.skipModules`.
- Corrected: `muraqib.docker` also runs the scan layer, which contacts the OSV service.

## 0.1.0

- Initial release: `Muraqib: Run Audit`, `Show Documentation` and `Show Last Report` commands, a severity/module report view (RTL friendly) and Problems-panel diagnostics.
