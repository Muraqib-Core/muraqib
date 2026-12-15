/**
 * Locating a statement in source text. Works on source whose strings, template text and comments are already
 * masked (see `maskLiteralsAndComments`), which keeps every offset equal to the offset in the original file.
 */

export const OPENERS = "([{";
export const CLOSERS = ")]}";

/** A statement located in the source. Offsets are into the original text (masked text has the same length). */
export interface Statement {
  start: number;
  /** Exclusive end: the index of the closing `;`, or just after the last token when there is none. */
  end: number;
}

/** Offset of the first character of `line` (1-based), or -1 when the source has fewer lines. */
export function lineStartOffset(source: string, line: number): number {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const next = source.indexOf("\n", offset);
    if (next === -1) return -1;
    offset = next + 1;
  }
  return offset;
}

function trimEndIndex(masked: string, start: number, index: number): number {
  let end = index;
  while (end > start && /\s/.test(masked.charAt(end - 1))) end--;
  return end;
}

/** After a newline at depth 0, does the expression go on (`.then(`, `?.`)? */
function continuesOnNextLine(masked: string, from: number): boolean {
  return /^\s*\.|^\s*\?\./.test(masked.slice(from));
}

/** End of the statement that starts at `start` (see {@link Statement.end}): a top-level `;`, an unmatched closer, or a newline the expression does not continue over. */
export function scanStatementEnd(masked: string, start: number): number {
  let depth = 0;
  for (let i = start; i < masked.length; i++) {
    const ch = masked.charAt(i);
    if (OPENERS.includes(ch)) {
      depth++;
    } else if (CLOSERS.includes(ch)) {
      if (depth === 0) return trimEndIndex(masked, start, i);
      depth--;
    } else if (depth === 0 && ch === ";") {
      return i;
    } else if (depth === 0 && ch === "\n" && !continuesOnNextLine(masked, i + 1)) {
      return trimEndIndex(masked, start, i);
    }
  }
  return trimEndIndex(masked, start, masked.length);
}

/** The statement that begins on `line` (1-based), or undefined when the line is blank / out of range. */
export function locateStatement(masked: string, line: number): Statement | undefined {
  const lineStart = lineStartOffset(masked, line);
  if (lineStart === -1) return undefined;
  const lineEnd = masked.indexOf("\n", lineStart);
  const text = masked.slice(lineStart, lineEnd === -1 ? masked.length : lineEnd);
  if (text.trim().length === 0) return undefined;
  const start = lineStart + (text.length - text.trimStart().length);
  return { start, end: scanStatementEnd(masked, start) };
}
