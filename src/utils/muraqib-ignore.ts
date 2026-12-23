import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import ignore from "ignore";

/** Name of the project-root file that lists paths agent-v2 must not report or touch. */
export const IGNORE_FILE = ".muraqibignore" as const;
/** Inline marker: a line containing it is skipped by the agent-v2 secrets detector (same as the v1 hook). */
export const SECRET_MARKER = "muraqib-ignore-secret" as const;
/** Inline marker: a line containing it is skipped by the agent-v2 env-usage detector. */
export const ENV_MARKER = "muraqib-ignore-env" as const;
/** Inline marker: a React finding on the line that contains it, or on the line right after it, is skipped by `ReactGuard`. */
export const REACT_MARKER = "muraqib-ignore-react" as const;
/** Inline marker: a security-pattern finding on the line that contains it, or on the line right after it, is skipped by `SecurityPatternsGuard`. */
export const SECURITY_MARKER = "muraqib-ignore-security" as const;

/** Tells whether a project-relative path is excluded by `.muraqibignore`. */
export type IgnoreMatcher = (file: string) => boolean;

/** Set while an audit runs with `--no-ignore`; concurrent audits do not see each other's setting. */
const ignoreDisabled = new AsyncLocalStorage<boolean>();

/**
 * Whether the running audit was asked to disregard `.muraqibignore` and `muraqib-ignore-secret`.
 *
 * @returns `true` inside {@link withIgnoreDisabled}
 */
export function isIgnoreDisabled(): boolean {
  return ignoreDisabled.getStore() === true;
}

/**
 * Runs `run` (and everything it awaits) as if the project had no `.muraqibignore` and no `muraqib-ignore-secret` marker.
 *
 * @param run - The audit work
 * @returns The value of `run`
 */
export function withIgnoreDisabled<T>(run: () => T): T {
  return ignoreDisabled.run(true, run);
}

/** Backslashes become `/` and a leading `./` is dropped, so Windows and POSIX paths behave alike. */
export function toPosixPath(file: string): string {
  let posix = file.split("\\").join("/");
  while (posix.startsWith("./")) posix = posix.slice(2);
  return posix;
}

/**
 * Loads `<projectRoot>/.muraqibignore` (gitignore syntax, handled by the `ignore` package; a UTF-8
 * BOM and CRLF line endings are accepted). Never throws.
 *
 * @param projectRoot - Project root folder
 * @returns A matcher, or `undefined` when the file is missing, unreadable or has no rules
 */
export function loadIgnoreMatcher(projectRoot: string): IgnoreMatcher | undefined {
  if (isIgnoreDisabled()) return undefined;
  let text: string;
  try {
    text = readFileSync(join(projectRoot, IGNORE_FILE), "utf-8");
  } catch {
    return undefined;
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (!lines.some((line) => line.trim() !== "" && !line.trimStart().startsWith("#"))) return undefined;
  const matcher = ignore();
  try {
    matcher.add(lines);
  } catch {
    return undefined;
  }
  return (file) => {
    const posix = toPosixPath(file);
    if (posix === "" || posix.startsWith("../") || isAbsolute(posix) || /^[A-Za-z]:/.test(posix)) return false;
    try {
      return matcher.ignores(posix);
    } catch {
      return false;
    }
  };
}

function relativeToRoot(projectRoot: string, file: string): string {
  return isAbsolute(file) ? relative(projectRoot, file) : file;
}

/**
 * Drops the items whose file is excluded by `.muraqibignore`. Items without a file are kept.
 * Order is preserved. With no ignore file the list is returned unchanged.
 *
 * @param projectRoot - Project root folder holding `.muraqibignore`
 * @param items - Issues (or any records) from any module
 * @param getFile - Reads the file path (absolute or project-relative) of an item, if it has one
 * @returns The items that are not ignored
 */
export function filterIgnored<T>(projectRoot: string, items: readonly T[], getFile: (item: T) => string | undefined): T[] {
  const matcher = loadIgnoreMatcher(projectRoot);
  if (matcher === undefined) return [...items];
  return items.filter((item) => {
    const file = getFile(item);
    return file === undefined || !matcher(relativeToRoot(projectRoot, file));
  });
}

/** Blanks every line NOT containing `marker` (line numbers are preserved): what {@link blankMarkedLines} took away. */
export function keepMarkedLines(content: string, marker: string): string {
  return content
    .split("\n")
    .map((line) => (line.includes(marker) ? line : ""))
    .join("\n");
}

/** Blanks every line containing `marker` (line numbers are preserved) so detectors never see it. */
export function blankMarkedLines(content: string, marker: string): string {
  if (!content.includes(marker)) return content;
  return content
    .split("\n")
    .map((line) => (line.includes(marker) ? "" : line))
    .join("\n");
}
