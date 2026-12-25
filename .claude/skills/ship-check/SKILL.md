---
name: ship-check
description: Use before publishing Muraqib (npm, VS Code extension, GitHub Action) to test what a user actually installs.
---

# What the user installs

Never publish or tag. Test only.

1. `npm pack`, install the tarball in an empty folder outside the repository, with and without
   the optional peers (`@google/genai`, `valibot`, `arktype`).
2. Run `muraqib --version`, `--help`, `audit` on an empty folder, a folder with no
   `package.json`, and a real project. No stack traces; exit codes match `docs/cli.md`.
3. Repeat the install on the oldest Node in `engines`. For Windows and macOS read the latest
   CI results; do not claim them from Linux.
4. Extension: `npm run package` in `extension/`, then check the `.vsix` file list.
5. `action.yml`: inputs, defaults and the version it installs match this release.
6. Versions, both CHANGELOG files, and every command in `README.md` match reality.
   Compare `npm view @muraqib/core version` with `package.json`.
