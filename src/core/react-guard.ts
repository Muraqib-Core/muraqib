/**
 * ReactGuard - mistakes that AI assistants (and people in a hurry) commonly write in React components.
 *
 * It reads `.tsx` and `.jsx` files only (never tests, fixtures or examples) and reports:
 * - `REACT_ASYNC_EFFECT` (warning): the callback given to `useEffect`, `useLayoutEffect` or `useInsertionEffect`
 *   is `async`. An async function returns a Promise, but React expects the callback to return nothing or a cleanup
 *   function: the cleanup is silently lost (listeners and timers are never removed), React logs a warning, and a
 *   rejection nobody awaits becomes an unhandled promise rejection.
 *
 * What it deliberately does NOT do: it is a lexical check on masked source, not a type checker. It does not look
 * for `dangerouslySetInnerHTML`, async JSX handlers or stale closures (`react-hooks/exhaustive-deps` already
 * covers the last one with real scope analysis). Public-prefixed secrets (`NEXT_PUBLIC_*_SECRET`) are reported by
 * `SecretGuard`, which owns the environment-file scanning.
 *
 * Suppress a finding with `muraqib-ignore-react` on the call's line or on the line above it, or list the file in
 * `.muraqibignore`. Every finding is a warning: this guard never fails an audit on its own.
 */
import { scanProjectFiles } from "../utils/file-scanner.js";
import { maskLiteralsAndComments } from "../utils/code-mask.js";
import { blankJsxText } from "../utils/jsx-text.js";
import { isNonProductionPath } from "../utils/non-production-path.js";
import { loadIgnoreMatcher, REACT_MARKER, toPosixPath } from "../utils/muraqib-ignore.js";
import { BaseGuard } from "./base-guard.js";
import type { AuditContext, AuditIssue, AuditResult } from "./types.js";

/** Stable code of the async-effect finding. */
export const REACT_ASYNC_EFFECT = "REACT_ASYNC_EFFECT" as const;

/** The only extensions this guard reads: React components live in JSX-capable files. */
const REACT_EXTENSIONS: string[] = ["tsx", "jsx"];

/**
 * An effect hook called with an `async` callback: `useEffect(async () => ...)`, `useEffect(async function () ...)`,
 * `React.useEffect(async x => ...)`. A name preceded by `.` (`obj.useEffect(`) or by a word character is not the
 * React hook, and `useEffect(() => { (async () => {})(); })` does not match because its first token is `(`.
 */
const ASYNC_EFFECT = /(?<![\w$.])(?:React\s*\.\s*)?(useEffect|useLayoutEffect|useInsertionEffect)\s*(?:<[^<>()=]*>\s*)?\(\s*async\b\s*(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/g;

/** A file that declares its own function or constant named like an effect hook: its calls are not React's. */
const OWN_HOOK_DECLARATION = /\b(?:function|const|let|var|class)\s+(?:useEffect|useLayoutEffect|useInsertionEffect)\b/;

/** One async effect callback found in a file. */
export interface AsyncEffectUse {
  /** 1-based line of the hook call. */
  line: number;
  /** Which hook: `useEffect`, `useLayoutEffect` or `useInsertionEffect`. */
  hook: string;
}

/**
 * Finds the effect hooks in one file whose callback is `async`.
 *
 * @param content - The file's source text
 * @returns The hook calls with an async callback, in source order. Text in comments, strings and JSX text does not
 *   count; a call whose line (or the line above) carries `muraqib-ignore-react` is skipped; a file that declares its
 *   own hook of that name yields nothing
 */
export function findAsyncEffects(content: string): AsyncEffectUse[] {
  if (!content.includes("async")) return [];
  const masked = maskLiteralsAndComments(blankJsxText(content));
  if (OWN_HOOK_DECLARATION.test(masked)) return [];
  const rawLines = content.split("\n");
  const found: AsyncEffectUse[] = [];
  for (const match of masked.matchAll(ASYNC_EFFECT)) {
    const line = masked.slice(0, match.index).split("\n").length;
    const marked = (rawLines[line - 1] ?? "").includes(REACT_MARKER) || (rawLines[line - 2] ?? "").includes(REACT_MARKER);
    if (!marked) found.push({ line, hook: match[1] ?? "useEffect" });
  }
  return found;
}

/**
 * Guard that reports React mistakes in `.tsx` and `.jsx` files: an `async` callback given to `useEffect`,
 * `useLayoutEffect` or `useInsertionEffect` (code `REACT_ASYNC_EFFECT`). Severity levels used: warning.
 */
export class ReactGuard extends BaseGuard {
  private readonly projectRoot: string;

  /**
   * @param projectRoot - Project root to scan
   * @param context - Optional audit context
   */
  constructor(projectRoot: string, context?: AuditContext) {
    super("react-guard", context);
    this.projectRoot = projectRoot;
  }

  /**
   * Scans the project's `.tsx` / `.jsx` files (tests, fixtures, examples and files in `.muraqibignore` excluded).
   *
   * @returns One `REACT_ASYNC_EFFECT` warning per async effect callback, or an ok result
   */
  async execute(): Promise<AuditResult> {
    const files = scanProjectFiles(this.projectRoot, REACT_EXTENSIONS, { includeTests: false });
    files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    const isIgnored = loadIgnoreMatcher(this.projectRoot);
    const issues: AuditIssue[] = [];
    for (const file of files) {
      const relative = toPosixPath(file.relativePath);
      if (isIgnored?.(relative) === true || isNonProductionPath(relative)) continue;
      for (const use of findAsyncEffects(file.content)) {
        issues.push(
          this.createIssue(
            REACT_ASYNC_EFFECT,
            "warning",
            "Async effect callback",
            `The callback of ${use.hook} in ${relative}:${use.line} is async, so it returns a Promise and React never runs its cleanup`,
            { file: relative, line: use.line },
            `Keep the ${use.hook} callback synchronous: declare an async function inside it, call it (\`void run();\`), and return the cleanup from the callback. Add \`${REACT_MARKER}\` to the line to keep it as is.`,
            ["react", "hooks"]
          )
        );
      }
    }
    return issues.length === 0 ? this.ok("No async effect callbacks found") : this.issues(issues, `${issues.length} async effect callback(s)`);
  }
}
