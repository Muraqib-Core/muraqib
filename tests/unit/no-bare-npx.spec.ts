import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

/**
 * The unscoped `muraqib` package on npm is not ours: run in a folder without a local install, `npx muraqib`
 * downloads and runs it (without asking in CI or without a TTY). Every command we show a person or an AI
 * agent must name our package: `npx -p @muraqib/core muraqib`.
 *
 * `npx --no-install` is not matched: it never downloads.
 */
const BARE_COMMAND = /\b(?:npx|bunx|(?:pnpm|yarn) dlx)(?:\s+(?:-y|--yes|-q|--quiet))*\s+muraqib(?:-agent)?(?![\w/-])/;

const ROOT = path.resolve(__dirname, "../..");
const SOURCES = ["src", "website/src", "docs", "examples", "bin", ".github/ISSUE_TEMPLATE", "README.md", "action.yml"];
const TEXT_FILE = /\.(?:[cm]?[jt]sx?|md|ya?ml|json|svg|html)$/;
/** Release history records what was true at the time. */
const HISTORY: ReadonlySet<string> = new Set(["src/webview/content/changelog.ts"]);

function textFiles(relative: string): string[] {
  const absolute = path.join(ROOT, relative);
  if (!statSync(absolute).isDirectory()) return TEXT_FILE.test(relative) ? [relative] : [];
  return readdirSync(absolute)
    .filter((name) => name !== "node_modules" && name !== "dist")
    .flatMap((name) => textFiles(`${relative}/${name}`));
}

describe("commands shown to users and agents", () => {
  test.each([
    "npx muraqib audit",
    "npx --yes muraqib agent",
    "npx -y muraqib-agent run",
    "npx muraqib@latest audit",
    "`npx muraqib`",
    "pnpm dlx muraqib audit",
  ])("the check catches %s", (command) => {
    expect(command).toMatch(BARE_COMMAND);
  });

  test.each(["npx -p @muraqib/core muraqib audit", "npx --no-install muraqib --version", "pnpm exec muraqib audit"])(
    "the check allows %s",
    (command) => {
      expect(command).not.toMatch(BARE_COMMAND);
    },
  );

  test("never run the unscoped muraqib package", () => {
    const offenders = SOURCES.flatMap(textFiles)
      .filter((file) => !HISTORY.has(file))
      .flatMap((file) =>
        readFileSync(path.join(ROOT, file), "utf8")
          .split("\n")
          .flatMap((line, index) => (BARE_COMMAND.test(line) ? [`${file}:${index + 1}`] : [])),
      );
    expect(offenders).toEqual([]);
  });
});
