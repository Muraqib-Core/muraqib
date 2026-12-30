/**
 * JSX-safe pre-pass for the source masks.
 *
 * The masks (`maskLiteralsAndComments`, `classifyCode`) know strings, comments, templates and regex literals but
 * not JSX, where the text between tags is neither code nor a string: `<p>Don't stop</p>` has an apostrophe that
 * is not a quote, `<p>see http://x.io</p>` has a `//` that is not a comment, `<code>a/*.ts</code>` has a `/*`
 * that opens no comment, a lone backtick opens no template, and `</b> ... </i>` is not a regex. Left alone,
 * each of those hides code or swallows lines, which corrupts every line-based rule.
 *
 * {@link blankJsxText} replaces the text children of JSX elements with spaces (line breaks and length are
 * kept, so line numbers and offsets stay valid). Attribute strings, `{expression}` containers (including
 * `{/* comment *\/}` and nested elements) and everything outside JSX are left untouched. It is a small scanner,
 * not a parser: it only needs to tell JSX from comparisons and generics (`a < b`, `<T,>(x: T) => x`), and it
 * never throws or loops (every step advances).
 */

/** Source extensions that cannot contain JSX; every other one may. */
const JSX_FREE_EXTENSIONS = /\.(?:ts|mts|cts)$/i;

/**
 * Whether a file may contain JSX (`.tsx`, `.jsx`, and plain `.js` / `.mjs` / `.cjs`, where React code often lives).
 *
 * @param file - File path or name
 * @returns `false` for `.ts`, `.mts` and `.cts`
 */
export function mayContainJsx(file: string): boolean {
  return !JSX_FREE_EXTENSIONS.test(file);
}

/** Characters after which an expression (so a JSX element) may start. */
const EXPRESSION_START = new Set(["(", ",", "=", ":", "?", "&", "|", "!", "{", "[", ";", "}", "~", "+", "-", "*", "%", "^"]);
/** Keywords after which an expression may start. */
const EXPRESSION_KEYWORD = /(?:^|[^\w$.])(?:return|yield|await|default|case|else|typeof|void|throw|in|of)$/;
const NAME_CHAR = /[\w$.:-]/;
const NAME_START = /[A-Za-z_$]/;

/** Longest stretch an element may span; an opening tag that is not closed within it is not treated as JSX. */
const MAX_ELEMENT_SPAN = 200_000;

/**
 * Work budget for opening tags that turn out not to be JSX, as a multiple of the file length.
 *
 * Every `<` that looks like the start of an element (`type F = <T>(x: T) => T;`) is scanned forward until its element
 * is closed or {@link MAX_ELEMENT_SPAN} is reached. When it is not closed, scanning restarts at the next `<`, so a file
 * with many such starts costs (number of starts x file length). The scanner counts the characters it visits in failed
 * attempts; once that count passes `WORK_BUDGET_FACTOR x file length + WORK_BUDGET_BASE`, every later `<` is treated
 * as "not JSX", exactly as an element that overflows {@link MAX_ELEMENT_SPAN} is. This bounds the total work by a
 * constant times the file length.
 *
 * The factor 32 means that a file may waste 32 full passes over itself before the budget applies; an ordinary file
 * with a few generic arrow functions in a `.tsx` file wastes a handful of passes at most, so its result is unchanged.
 */
const WORK_BUDGET_FACTOR = 32;

/**
 * Constant part of the work budget: one worst-case failed attempt ({@link MAX_ELEMENT_SPAN}), so a small file is
 * never limited by a budget smaller than a single legitimate attempt.
 */
const WORK_BUDGET_BASE = MAX_ELEMENT_SPAN;

/** Deepest element nesting followed. The scanner is recursive, so a file nested far beyond real code would overflow the stack. */
const MAX_ELEMENT_DEPTH = 500;

class Scanner {
  /** Text ranges to blank. A range is only kept once its element is known to be closed. */
  private readonly ranges: Array<[number, number]> = [];

  /** Characters visited by the scanning loops so far; a failed attempt is measured as the difference before and after. */
  private work = 0;

  /** Characters visited by attempts to scan an element that was not closed (see {@link WORK_BUDGET_FACTOR}). */
  private wasted = 0;

  /** Wasted work after which no further `<` is taken for the start of an element. */
  private readonly budget: number;
  private nesting = 0;

  /**
   * Whether an open element must be given up: the budget is spent, so what it encloses can no longer be told apart. The
   * enclosing elements end at once too; when each of them read on to the end of the file, 500 levels cost 500 passes.
   */
  private get givenUp(): boolean {
    return this.nesting > 0 && this.wasted > this.budget;
  }

  constructor(private readonly source: string) {
    this.budget = WORK_BUDGET_FACTOR * source.length + WORK_BUDGET_BASE;
  }

  result(): string {
    const out = this.source.split("");
    for (const [from, to] of this.ranges) {
      for (let i = from; i < to; i++) if (out[i] !== "\n" && out[i] !== "\r") out[i] = " ";
    }
    return out.join("");
  }

  private at(index: number): string {
    return this.source.charAt(index);
  }

  /** Marks `[from, to)` to be blanked (line breaks stay). */
  private blank(from: number, to: number): void {
    if (to > from) this.ranges.push([from, to]);
  }

  /** End (exclusive) of the string, template or comment that starts at `i`, or -1 when `i` starts none. */
  private tokenEnd(i: number): number {
    const ch = this.at(i);
    if (ch === "/" && this.at(i + 1) === "/") {
      const end = this.source.indexOf("\n", i);
      return end === -1 ? this.source.length : end;
    }
    if (ch === "/" && this.at(i + 1) === "*") {
      const end = this.source.indexOf("*/", i + 2);
      return end === -1 ? this.source.length : end + 2;
    }
    if (ch === '"' || ch === "'") return this.quoteEnd(i, ch);
    if (ch === "`") return this.templateEnd(i);
    return -1;
  }

  private quoteEnd(start: number, quote: string): number {
    for (let i = start + 1; i < this.source.length; i++) {
      const ch = this.at(i);
      if (ch === "\\") i++;
      else if (ch === quote) return i + 1;
      else if (ch === "\n") return i;
    }
    return this.source.length;
  }

  private templateEnd(start: number): number {
    let i = start + 1;
    while (i < this.source.length) {
      const ch = this.at(i);
      if (ch === "\\") i += 2;
      else if (ch === "`") return i + 1;
      else if (ch === "$" && this.at(i + 1) === "{") i = this.code(i + 2, true);
      else i++;
    }
    return this.source.length;
  }

  /** Whether the `<` at `i` starts a JSX element (not a comparison, a shift or a generic list). */
  private startsJsx(i: number, previous: string, before: string): boolean {
    const next = this.at(i + 1);
    const expressionAllowed =
      previous === "" || EXPRESSION_START.has(previous) || (previous === ">" && before.trimEnd().endsWith("=>")) || EXPRESSION_KEYWORD.test(before.trimEnd());
    if (!expressionAllowed) return false;
    if (next === ">") return true;
    if (!NAME_START.test(next)) return false;
    let j = i + 1;
    while (NAME_CHAR.test(this.at(j))) j++;
    const afterName = this.source.slice(j).match(/^\s*(\S?)/)?.[1] ?? "";
    if (afterName === "," || /^\s+extends\s/.test(this.source.slice(j, j + 12))) return false;
    return true;
  }

  /**
   * Scans code from `i`. With `braces` it stops after the `}` that closes the container and returns the index
   * just past it; otherwise it scans to the end of the file.
   */
  code(from: number, braces: boolean): number {
    let depth = 0;
    let previous = "";
    let before = "";
    let i = from;
    while (i < this.source.length) {
      if (this.givenUp) return this.source.length;
      this.work++;
      const token = this.tokenEnd(i);
      if (token !== -1) {
        i = Math.max(token, i + 1);
        previous = "x";
        before = "";
        continue;
      }
      const ch = this.at(i);
      if (ch === "<" && this.wasted <= this.budget && this.startsJsx(i, previous, before)) {
        const mark = this.ranges.length;
        const workBefore = this.work;
        const wastedBefore = this.wasted;
        const end = this.element(i, i + MAX_ELEMENT_SPAN);
        if (end !== -1) {
          i = end;
          previous = ")";
          before = "";
          continue;
        }
        this.ranges.length = mark;
        // The failed attempt already includes the failed attempts nested in it, so they are replaced, not added.
        this.wasted = Math.max(this.wasted, wastedBefore + (this.work - workBefore));
      }
      if (ch === "{") depth++;
      else if (ch === "}") {
        if (braces && depth === 0) return i + 1;
        depth--;
      }
      if (!/\s/.test(ch)) {
        before = (before + ch).slice(-12);
        previous = ch;
      } else before = (before + ch).slice(-12);
      i++;
    }
    return i;
  }

  /** Scans the element that opens at `open` (`<`); returns the index just past its end, or -1 when it is not closed. */
  private element(open: number, limit: number): number {
    if (this.nesting >= MAX_ELEMENT_DEPTH) {
      // Give up on JSX for the rest of the file, as an exhausted work budget does.
      this.wasted = Number.POSITIVE_INFINITY;
      return -1;
    }
    this.nesting++;
    const end = this.elementBody(open, limit);
    this.nesting--;
    return end;
  }

  private elementBody(open: number, limit: number): number {
    const tag = this.tag(open);
    if (tag === undefined) return -1;
    if (tag.selfClosing) return tag.end;
    // Children: text is blanked; `{` opens an expression container; `<` opens a child or the closing tag.
    let i = tag.end;
    let textStart = i;
    while (i < this.source.length && i < limit) {
      this.work++;
      const ch = this.at(i);
      if (ch === "{") {
        this.blank(textStart, i);
        i = this.code(i + 1, true);
        textStart = i;
      } else if (ch === "<") {
        this.blank(textStart, i);
        if (this.at(i + 1) === "/") {
          const end = this.source.indexOf(">", i);
          return end === -1 ? -1 : end + 1;
        }
        const child = this.element(i, limit);
        if (child === -1) return -1;
        i = child;
        textStart = i;
      } else i++;
    }
    return -1;
  }

  /** Scans an opening tag from `<`: where it ends and whether it is self-closing; `undefined` when it never ends. */
  private tag(open: number): { end: number; selfClosing: boolean } | undefined {
    let i = open + 1;
    while (i < this.source.length) {
      this.work++;
      const ch = this.at(i);
      if (ch === "/" && this.at(i + 1) === ">") return { end: i + 2, selfClosing: true };
      if (ch === ">") return { end: i + 1, selfClosing: false };
      if (ch === "{") i = this.code(i + 1, true);
      else if (ch === '"' || ch === "'") {
        const end = this.source.indexOf(ch, i + 1);
        i = end === -1 ? this.source.length : end + 1;
      } else i++;
    }
    return undefined;
  }
}

/**
 * Blanks the text children of every JSX element in `source`, so the source masks cannot be confused by an
 * apostrophe, `//`, `/*` or backtick that is only text. Line breaks and length are kept.
 *
 * @param source - Source of a file that may contain JSX
 * @returns The same source with JSX text replaced by spaces
 */
export function blankJsxText(source: string): string {
  if (!source.includes("<")) return source;
  const scanner = new Scanner(source);
  scanner.code(0, false);
  return scanner.result();
}
