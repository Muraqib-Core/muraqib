/**
 * A read-only view of one source file for the security-pattern rules.
 *
 * It blanks JSX text first (so an apostrophe or `//` in a component cannot hide code or invent a comment) and then
 * classifies every character as code, string/regex text or comment. Unlike `maskLiteralsAndComments` the string
 * text is still readable, because some rules need a literal's value (a secret's length, the start of a query);
 * a rule only decides what is code by asking {@link SourceView.isCode}. Offsets and line numbers are those of the
 * original file: nothing is removed, only JSX text is replaced by spaces.
 */
import { classifyCode, KIND_CODE } from "../../utils/source-code-mask.js";
import { blankJsxText, mayContainJsx } from "../../utils/jsx-text.js";

/** Longest call or object a rule follows, in characters; a longer one is not analysed. */
const MAX_SPAN = 4000;

/** A half-open `[start, end)` range of the view's source text. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** What the rules know about one file. */
export interface SourceView {
  /** The text with JSX text blanked; same length and line breaks as the file. */
  readonly source: string;
  /** The file name the view was made for. */
  readonly file: string;
  /** Whether the character at `index` is code (not a comment, a string or a regex). */
  isCode(index: number): boolean;
  /** 1-based line of an offset. */
  lineAt(index: number): number;
  /** The arguments of the call whose `(` is at `open`, or `undefined` when it is not closed within a sensible span. */
  callArguments(open: number): Span[] | undefined;
  /** The code characters of a span, with everything else (strings, comments) replaced by spaces. */
  codeText(span: Span): string;
  /** The runs of consecutive code characters of a span (template `${...}` expressions are code, their text is not). */
  codeRuns(span: Span): string[];
  /** Index of the `{` that opens the block or object around `index`, or `undefined`. */
  enclosingBrace(index: number): number | undefined;
  /** Index of the last non-blank character before `index`, or `undefined`. */
  previousSignificant(index: number): number | undefined;
}

const OPENERS = "([{";
const CLOSERS = ")]}";

/**
 * Builds the view of a file.
 *
 * @param content - The file's text (LF or CRLF)
 * @param file - File name; decides whether JSX text is blanked
 * @returns The view
 */
export function createSourceView(content: string, file: string): SourceView {
  const source = mayContainJsx(file) ? blankJsxText(content) : content;
  const kinds = classifyCode(source);
  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) lineStarts.push(i + 1);

  const isCode = (index: number): boolean => kinds[index] === KIND_CODE;

  const lineAt = (index: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((lineStarts[mid] ?? 0) <= index) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };

  const callArguments = (open: number): Span[] | undefined => {
    const limit = Math.min(source.length, open + MAX_SPAN);
    const spans: Span[] = [];
    let depth = 0;
    let start = open + 1;
    for (let i = open; i < limit; i++) {
      if (!isCode(i)) continue;
      const ch = source.charAt(i);
      if (OPENERS.includes(ch)) depth++;
      else if (CLOSERS.includes(ch)) {
        depth--;
        if (depth === 0) {
          if (source.slice(start, i).trim() !== "") spans.push({ start, end: i });
          return spans;
        }
      } else if (ch === "," && depth === 1) {
        spans.push({ start, end: i });
        start = i + 1;
      }
    }
    return undefined;
  };

  const codeText = (span: Span): string => {
    let out = "";
    for (let i = span.start; i < span.end; i++) out += isCode(i) ? source.charAt(i) : source.charAt(i) === "\n" ? "\n" : " ";
    return out;
  };

  const codeRuns = (span: Span): string[] => {
    const runs: string[] = [];
    let current = "";
    for (let i = span.start; i < span.end; i++) {
      if (isCode(i)) current += source.charAt(i);
      else if (current !== "") {
        runs.push(current);
        current = "";
      }
    }
    if (current !== "") runs.push(current);
    return runs;
  };

  const enclosingBrace = (index: number): number | undefined => {
    let depth = 0;
    const floor = Math.max(0, index - MAX_SPAN);
    for (let i = index - 1; i >= floor; i--) {
      if (!isCode(i)) continue;
      const ch = source.charAt(i);
      if (ch === "}") depth++;
      else if (ch === "{") {
        if (depth === 0) return i;
        depth--;
      }
    }
    return undefined;
  };

  const previousSignificant = (index: number): number | undefined => {
    for (let i = index - 1; i >= 0; i--) if (source.charAt(i).trim() !== "") return i;
    return undefined;
  };

  return { source, file, isCode, lineAt, callArguments, codeText, codeRuns, enclosingBrace, previousSignificant };
}
