/**
 * Where a statement sits: in which function (async or not) and inside which JSX attribute. Both are read from
 * the braces that are still open at a character offset of masked source (strings, comments and JSX text
 * blanked), so they are only asked for lines a rule has already flagged: the walk is linear in the offset.
 */

/** What encloses a statement. `none` is the top level of the module. */
export type EnclosingFunction = "async" | "sync" | "none";

/** Words that open a block with `(...)` before the brace that is not a function. */
const CONTROL_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "with"]);

/**
 * Index of every `{` that is still open at `offset`, innermost first.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the statement
 * @returns Offsets of the unmatched opening braces before `offset`
 */
export function openBracesAt(masked: string, offset: number): number[] {
  const open: number[] = [];
  let closed = 0;
  for (let i = Math.min(offset, masked.length) - 1; i >= 0; i--) {
    const ch = masked[i];
    if (ch === "}") closed++;
    else if (ch === "{") {
      if (closed > 0) closed--;
      else open.push(i);
    }
  }
  return open;
}

/** Index of the `(` that matches the `)` at `close`, or -1. */
function matchingParen(masked: string, close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const ch = masked[i];
    if (ch === ")") depth++;
    else if (ch === "(" && --depth === 0) return i;
  }
  return -1;
}

/** The word that ends `text` (after trimming), or `""`. */
function lastWord(text: string): string {
  return /([A-Za-z_$][\w$]*)\s*$/.exec(text)?.[1] ?? "";
}

/** `text` without a trailing generic parameter list (`<T,>`, `<K extends keyof V>`) and trailing space. */
const withoutGenerics = (text: string): string => text.replace(/<[^<>]*>\s*$/, "").trimEnd();

/** The longest header looked at before an opening brace. */
const HEADER_CHARS = 600;
/** `function`, `async function`, `function*` and an optional name at the end of a header. */
const FUNCTION_KEYWORD = /(?:^|[^\w$.])(async\s+)?function\s*\*?\s*(?:[A-Za-z_$][\w$]*)?$/;
/** A return type between the parameter list and the arrow or the brace: `): Promise<void>`. */
const RETURN_TYPE = /\)\s*:[^=;{}]*$/;

/** Kind of an arrow function whose parameters end `beforeArrow` (the text before `=>`). */
function arrowKind(masked: string, start: number, beforeArrow: string): "async" | "sync" {
  const body = beforeArrow.trimEnd();
  let close = -1;
  if (body.endsWith(")")) close = start + body.length - 1;
  else {
    const returnType = RETURN_TYPE.exec(body);
    if (returnType !== null) close = start + returnType.index;
  }
  if (close === -1) {
    // `x =>`: a single parameter without parentheses
    const before = withoutGenerics(masked.slice(Math.max(0, start), start + body.length - lastWord(body).length));
    return lastWord(before) === "async" ? "async" : "sync";
  }
  const open = matchingParen(masked, close);
  return open !== -1 && lastWord(withoutGenerics(masked.slice(Math.max(0, open - 60), open))) === "async" ? "async" : "sync";
}

/**
 * What the `{` at `brace` opens: an arrow function, a `function`, or a method (async or not), or something
 * that is not a function (a control block, an object literal, a class, a JSX container).
 *
 * @param masked - Masked source
 * @param brace - Offset of the opening brace
 * @returns `"async"`, `"sync"`, or `undefined` when the block is not a function body
 */
function functionBodyKind(masked: string, brace: number): "async" | "sync" | undefined {
  const start = Math.max(0, brace - HEADER_CHARS);
  const head = masked.slice(start, brace).trimEnd();
  if (head.endsWith("=>")) return arrowKind(masked, start, head.slice(0, -2));
  const hasReturnType = RETURN_TYPE.test(head);
  if (!head.endsWith(")") && !hasReturnType) return undefined;
  const close = head.endsWith(")") ? start + head.length - 1 : start + (RETURN_TYPE.exec(head)?.index ?? 0);
  const open = matchingParen(masked, close);
  if (open === -1) return undefined;
  const beforeParams = withoutGenerics(masked.slice(Math.max(0, open - 80), open));
  const declaration = FUNCTION_KEYWORD.exec(beforeParams);
  if (declaration !== null) return declaration[1] === undefined ? "sync" : "async";
  const name = lastWord(beforeParams);
  if (name === "" || CONTROL_KEYWORDS.has(name)) return undefined;
  return lastWord(beforeParams.slice(0, beforeParams.length - name.length)) === "async" ? "async" : "sync";
}

/**
 * The function whose body contains `offset`: `async`, `sync` (an ordinary function, arrow or method), or `none` at
 * the top level of the module. Blocks that are not functions (`if`, `for`, `try`, object literals, JSX
 * containers) are looked through.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the statement
 * @returns What encloses the statement
 */
export function enclosingFunction(masked: string, offset: number): EnclosingFunction {
  for (const brace of openBracesAt(masked, offset)) {
    const kind = functionBodyKind(masked, brace);
    if (kind !== undefined) return kind;
  }
  return "none";
}

/** `name=` right before a brace: a JSX attribute (`onClick={`), not a declaration (`const x = {`). */
const ATTRIBUTE_BEFORE_BRACE = /(?:^|[\s"'}\])])[A-Za-z_][\w:-]*=$/;

/**
 * Whether `offset` is inside a JSX attribute value (`onClick={() => { ... }}`, `render={...}`): an open `{`
 * that directly follows `name=`. Used so that a handler passed as a prop is not read as nested callbacks.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the statement
 * @returns `true` inside an attribute container
 */
export function insideJsxAttribute(masked: string, offset: number): boolean {
  return openBracesAt(masked, offset).some((brace) => ATTRIBUTE_BEFORE_BRACE.test(masked.slice(Math.max(0, brace - 80), brace)));
}
