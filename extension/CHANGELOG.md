# Changelog

## 1.9.1

The bundled engine is Muraqib 1.9.1.

- Muraqib no longer writes through a symbolic link that leads outside the audited project.
- A large or unusual file no longer stalls an audit.
- The extension page now has a two-minute video.

## 1.9.0

The bundled engine is Muraqib 1.9.0: a circular import is now a warning, not an error, and some broken or unusual files no longer stop a module.

- New logo: an eye between code brackets.
- Muraqib has its own icon in the Activity Bar, with a Run Audit button and a summary of the last audit.
- The status bar item shows the Muraqib logo and appears as soon as VS Code starts.
- New setting `muraqib.runOnOpen` (off by default) audits a folder when it is opened.
- Image findings show the path inside the project, so they reach the Problems panel and open on click.
- `memory-guard` no longer runs in the extension: it measured VS Code, not your project.

## 1.8.0

The version now follows the Muraqib engine it ships with.

- The bundled engine is updated to Muraqib 1.8.0 plus the changes on `main` since: more security rules (NoSQL injection, SSRF, open redirect, XSS, password handling), and SQL, `eval` and shell built from request input are now errors, so a project that passed before can fail.
- The report says what the audit did not cover: issues hidden by `.muraqibignore`, files that could not be analysed, and file types a module does not read.
- New setting `muraqib.skipModules`.
- Corrected: `muraqib.docker` also runs the scan layer, which contacts the OSV service.

## 0.1.0

- Initial release: `Muraqib: Run Audit`, `Show Documentation` and `Show Last Report` commands, a severity/module report view (RTL friendly) and Problems-panel diagnostics.
