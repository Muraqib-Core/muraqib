/**
 * Decides whether a regular expression proves that a text cannot change a SQL statement. Only letters, digits, `_` and
 * `.` count as harmless; a `-` is accepted as a single separator (a UUID, a date) but not inside a repeated class,
 * because `--` starts a comment.
 */

/** One harmless unit: an escape, a class of harmless characters or a plain character. */
const SAFE_CLASS = String.raw`\[(?:\\[wd.]|[A-Za-z0-9]-[A-Za-z0-9]|[A-Za-z0-9_.])+\]`;
const SAFE_UNIT = new RegExp(String.raw`^(?:\\[wdbB.]|${SAFE_CLASS}|[A-Za-z0-9_])`);
const QUANTIFIER = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/;
const NEGATED_SAFE_CLASS = /^\[\^(?:\\[wd.]|[A-Za-z0-9]-[A-Za-z0-9]|[A-Za-z0-9_.])+\]\+?$/;

/** Whether the pattern, without its anchors, can match harmless text only. */
function isHarmless(pattern: string): boolean {
  let rest = pattern;
  let depth = 0;
  let separator = false;
  while (rest !== "") {
    const group = /^\((?:\?:)?/.exec(rest)?.[0];
    const unit = SAFE_UNIT.exec(rest)?.[0];
    if (group !== undefined) {
      depth++;
      rest = rest.slice(group.length);
    } else if (rest.startsWith(")")) {
      // A repeated group that starts or ends with a separator could produce `--`.
      if (separator && QUANTIFIER.test(rest.slice(1))) return false;
      depth--;
      rest = rest.slice(1).replace(QUANTIFIER, "");
    } else if (rest.startsWith("|")) {
      if (depth === 0) return false;
      rest = rest.slice(1);
      separator = false;
    } else if (/^\\?-/.test(rest)) {
      rest = rest.replace(/^\\?-/, "");
      if (separator || QUANTIFIER.test(rest)) return false;
      separator = true;
    } else if (unit !== undefined) {
      rest = rest.slice(unit.length).replace(QUANTIFIER, "");
      separator = false;
    } else {
      return false;
    }
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Whether a text that matches the expression is harmless in SQL: it is anchored at both ends and allows only harmless
 * characters (`/^[a-z_]+$/i`, `/^\d+$/`, `/^(?:asc|desc)$/`).
 *
 * @param regex - Source and flags of the expression
 * @returns `true` when a match proves the text is safe
 */
export function provesHarmless(regex: { source: string; flags: string }): boolean {
  const { source, flags } = regex;
  return !flags.includes("m") && source.startsWith("^") && source.endsWith("$") && !source.endsWith("\\$") && isHarmless(source.slice(1, -1));
}

/** Characters that cannot end a quoted SQL text: everything but the quotes and the backslash. */
const QUOTE_FREE_CLASS = /^\[(?!\^)(?:\\[wds.\-/#+*?()[\]{}|$^]|[^\\\]'"`])+\]/;
const QUOTE_FREE_UNIT = /^(?:\\[wdsbB.\-/#+*?()[\]{}|$^]|[^\\[\]().|*+?{}^$'"`])/;

/**
 * Whether a text that matches the expression holds no quote and no backslash, so it stays data between SQL quotes:
 * `/^[\w .#-]+$/`. It says nothing about the text outside quotes.
 */
export function provesQuoteFree(regex: { source: string; flags: string }): boolean {
  const { source, flags } = regex;
  if (flags.includes("m") || !source.startsWith("^") || !source.endsWith("$") || source.endsWith("\\$")) return false;
  let rest = source.slice(1, -1);
  while (rest !== "") {
    const unit = (QUOTE_FREE_CLASS.exec(rest) ?? QUOTE_FREE_UNIT.exec(rest))?.[0];
    if (unit === undefined) return false;
    rest = rest.slice(unit.length).replace(QUANTIFIER, "");
  }
  return true;
}

/** The quote that `text.replace(regex, replacement)` doubles, the standard escape of a quoted name: `/"/g` and `""`. */
export function doubledQuote(pattern: { source: string; flags: string }, replacement: string): string | undefined {
  const { source, flags } = pattern;
  // A doubled `'` is left out: MySQL also reads `\'` as an escaped quote, so doubling alone does not protect a string.
  return flags.includes("g") && (source === '"' || source === "`") && replacement === source + source ? source : undefined;
}

/** Whether `text.replace(regex, "")` removes everything but harmless characters: `/[^a-z0-9_]/gi`. */
export function stripsToHarmless(regex: { source: string; flags: string }): boolean {
  return regex.flags.includes("g") && NEGATED_SAFE_CLASS.test(regex.source);
}
