/**
 * Finds a call that is a statement of its own: `save(1);`, `this.sync(a, b)` or a multi-line
 * `Promise.all([...]);`. It works on source whose strings and comments are already masked
 * (see `maskLiteralsAndComments`) and never guesses what the callee returns: callers decide that.
 */

/** Longest call (from `(` to the matching `)`) that is examined; a longer one is left alone. */
const MAX_CALL_LENGTH = 20_000;

/** `Promise.all`, `this.name`, or a plain identifier, directly followed by `(` (an optional `<T>` type argument list is allowed). */
const CALLEE = /^(Promise\s*\.\s*(?:all|allSettled|race|any)|(?:this\s*\.\s*)?[A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\s*\(/;

/** The next statement continues this one when it starts with one of these (`.then(`, `?.`, an operator, a template). */
const NEXT_LINE_CONTINUES = /^(?:\.|\?\.|[(`[+\-*/%|&?:,=<>])/;

/** A call that is a whole statement. */
export interface BareCall {
  /** The callee without spaces: `save`, `this.save` or `Promise.all`. */
  callee: string;
  /** Index of the `(` of the call. */
  open: number;
  /** Index of the matching `)`. */
  close: number;
}

/**
 * Index of the `)` matching the `(` at `open`, or -1 (unbalanced, or farther than `limit` characters).
 *
 * @param source - Masked source
 * @param open - Index of the `(`
 * @param limit - Largest distance to search (default: to the end)
 * @returns Index of the matching `)`, or -1
 */
export function findClosingParen(source: string, open: number, limit: number = Number.POSITIVE_INFINITY): number {
  let depth = 0;
  const end = Math.min(source.length, open + limit);
  for (let i = open; i < end; i++) {
    const ch = source.charAt(i);
    if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i;
  }
  return -1;
}

function lineEnd(source: string, from: number): number {
  const index = source.indexOf("\n", from);
  return index === -1 ? source.length : index;
}

/** First non-blank line after `from`, trimmed ("" when there is none). */
function nextNonBlankLine(source: string, from: number): string {
  let cursor = from;
  while (cursor < source.length) {
    const end = lineEnd(source, cursor);
    const text = source.slice(cursor, end).trim();
    if (text.length > 0) return text;
    cursor = end + 1;
  }
  return "";
}

/**
 * Whether the statement ends with the call closed at `close`: only `;`, or the `}` of the block, follows it on the
 * line (`save(); next()`, `save() }`), or nothing does and the next line does not continue it.
 *
 * @param masked - Source with strings and comments masked
 * @param close - Index of the `)` of the call
 * @returns `true` when the call is the end of its statement
 */
export function endsStatement(masked: string, close: number): boolean {
  const end = lineEnd(masked, close + 1);
  const rest = masked.slice(close + 1, end).trim();
  if (rest === "") return !NEXT_LINE_CONTINUES.test(nextNonBlankLine(masked, end + 1));
  return rest.startsWith(";") || rest.startsWith("}");
}

/**
 * The call that is the whole statement starting at the first non-blank character of the line at
 * `lineStart`: its closing parenthesis must end the statement (see {@link endsStatement}).
 * `await x()`, `return x()`, `void x()`, `a = x()`, `x().then(...)`, `x(1) || y()` and `foo(x())` are not bare.
 *
 * @param masked - Source with strings and comments masked
 * @param lineStart - Offset of the first character of the line
 * @returns The call, or `undefined` when the line does not start a bare call
 */
export function bareCallAt(masked: string, lineStart: number): BareCall | undefined {
  let start = lineStart;
  while (masked.charAt(start) === " " || masked.charAt(start) === "\t") start++;
  const head = CALLEE.exec(masked.slice(start, start + 200));
  if (head === null || head[1] === undefined) return undefined;
  const open = start + head[0].length - 1;
  const close = findClosingParen(masked, open, MAX_CALL_LENGTH);
  if (close === -1) return undefined;
  if (!endsStatement(masked, close)) return undefined;
  return { callee: head[1].replace(/\s+/g, ""), open, close };
}
