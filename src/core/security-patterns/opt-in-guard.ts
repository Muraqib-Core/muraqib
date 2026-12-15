/**
 * Tells whether a risky setting sits behind an explicit opt-in or a development-only condition, so a rule can
 * leave it alone: `ssl: allowInsecureSsl ? { rejectUnauthorized: false } : {}`, `if (process.env.DEBUG_TLS) { ... }`,
 * `isDev && { rejectUnauthorized: false }`. It is a lexical check, not data-flow analysis.
 */
import type { SourceView } from "./source-view.js";

/** Words of a condition that make the setting an opt-in: an environment read, `NODE_ENV`, or a flag named like one. */
const OPT_IN_CONDITION = /process\s*\.\s*env|NODE_ENV|insecure|unsafe|allow|skip|disable|debug|\bdev\b|development|local|\btest\b|isTest/i;

/** A `?` that is a ternary, not `?.` or `??`. */
const TERNARY = /\?(?![.?])/;

/** How many enclosing blocks or objects are looked at. */
const MAX_LEVELS = 4;

/** Index of the `(` that closes at `close`, searching backwards through code only. */
function matchingOpenParen(view: SourceView, close: number): number | undefined {
  let depth = 0;
  for (let i = close; i >= Math.max(0, close - 2000); i--) {
    if (!view.isCode(i)) continue;
    const ch = view.source.charAt(i);
    if (ch === ")") depth++;
    else if (ch === "(") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return undefined;
}

/** The condition of an `if (...)` whose `)` is at `close`, or `undefined` when the parenthesis is not an `if`'s. */
function ifCondition(view: SourceView, close: number): string | undefined {
  const open = matchingOpenParen(view, close);
  if (open === undefined) return undefined;
  const before = view.source.slice(Math.max(0, open - 12), open).trimEnd();
  return /(?:^|[^\w$])if$/.test(before) ? view.source.slice(open + 1, close) : undefined;
}

/**
 * Whether the pattern at `index` is conditional on an opt-in flag.
 *
 * @param view - The file's view
 * @param index - Offset of the risky setting
 * @returns `true` when a ternary, `&&`, or an `if` on an environment read or an opt-in-named flag controls it
 */
export function isBehindOptIn(view: SourceView, index: number): boolean {
  const lineStart = view.source.lastIndexOf("\n", index - 1) + 1;
  const prefix = view.codeText({ start: lineStart, end: index });
  if (TERNARY.test(prefix) || prefix.includes("&&")) return true;
  if (/\bif\s*\(/.test(prefix) && OPT_IN_CONDITION.test(prefix)) return true;

  const previousLine = view.source.slice(0, Math.max(0, lineStart - 1)).split("\n").pop()?.trim() ?? "";
  const bare = /^(?:\}\s*)?(?:else\s+)?if\s*\((.*)\)\s*$/.exec(previousLine);
  if (bare?.[1] !== undefined && OPT_IN_CONDITION.test(bare[1])) return true;

  let position = index;
  for (let level = 0; level < MAX_LEVELS; level++) {
    const brace = view.enclosingBrace(position);
    if (brace === undefined) return false;
    const before = view.previousSignificant(brace);
    if (before !== undefined) {
      const ch = view.source.charAt(before);
      if (ch === "?" || (ch === "&" && view.source.charAt(before - 1) === "&")) return true;
      if (ch === ")") {
        const condition = ifCondition(view, before);
        if (condition !== undefined && OPT_IN_CONDITION.test(condition)) return true;
      }
    }
    position = brace;
  }
  return false;
}
