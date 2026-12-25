/**
 * Where a statement sits: in which function (async or not) and inside which JSX attribute. Both are read from
 * the braces that are still open at a character offset of masked source (strings, comments and JSX text
 * blanked), so they are asked for again and again: the brackets of a file are indexed once (see `source-index.ts`).
 */

import { findClosingParen } from "./bare-call.js";
import { anyBrackets, braces, fromEnclosingBraces, memoPerSource, parenTable } from "./source-index.js";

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
  const index = braces(masked);
  const open: number[] = [];
  for (let brace = index.innermost(offset); brace !== -1; brace = index.outer(brace)) open.push(brace);
  return open;
}

/** Index of the `(` that matches the `)` at `close`, or -1. */
function matchingParen(masked: string, close: number): number {
  return parenTable(masked).openOf[close] ?? -1;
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
function readFunctionBodyKind(masked: string, brace: number): "async" | "sync" | undefined {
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

/** {@link readFunctionBodyKind}, read once per brace: every statement inside a block asks about the same one. */
const functionBodyKind = memoPerSource(readFunctionBodyKind);

const enclosingBodyKind = fromEnclosingBraces(functionBodyKind);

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
  return enclosingBodyKind(masked, offset) ?? "none";
}

/** Header of a block that only describes types: `interface X extends Y`, `declare namespace N`, `type X = {` or `type X = A & {`. */
const TYPE_BLOCK_HEADER = /(?:^|[\s;}])(?:interface\s+[A-Za-z_$][\w$]*[^{;]*|declare\s+(?:namespace|module|global)\b[^{;]*|type\s+[A-Za-z_$][\w$]*[^=;{]*=[^;{]*)$/;

const insideTypeBlock = fromEnclosingBraces((masked, brace) =>
  TYPE_BLOCK_HEADER.test(masked.slice(Math.max(0, brace - HEADER_CHARS), brace).trimEnd()) ? true : undefined,
);

/**
 * Whether `offset` is inside an `interface`, a `declare namespace/module/global` or an object type of a `type` alias:
 * a place where `fetch(request): Promise<X>;` declares a member and never calls anything.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the statement
 * @returns `true` inside a type-only block
 */
export function insideTypeDeclaration(masked: string, offset: number): boolean {
  return insideTypeBlock(masked, offset) ?? false;
}

/** Longest parameter list followed when checking for a declaration signature, in characters. */
const SIGNATURE_PARAMS_CHARS = 20_000;

/**
 * Whether the statement starting at `offset` is a method signature rather than a call: its parameter list, which may
 * span many lines, is followed by a `:` return type (`fetch(request: {\n ...\n }): Promise<X>;`). A call is followed by
 * `;`, a line break or a `.then`.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the first character of the statement's line
 * @returns `true` for a signature
 */
export function isDeclarationSignature(masked: string, offset: number): boolean {
  const open = masked.indexOf("(", offset);
  if (open === -1) return false;
  const close = findClosingParen(masked, open, SIGNATURE_PARAMS_CHARS);
  if (close === -1) return false;
  return /^\s*\??\s*:/.test(masked.slice(close + 1, close + 40));
}

/** `name=` right before a brace: a JSX attribute (`onClick={`), not a declaration (`const x = {`). */
const ATTRIBUTE_BEFORE_BRACE = /(?:^|[\s"'}\])])[A-Za-z_][\w:-]*=$/;

const insideAttributeBrace = fromEnclosingBraces((masked, brace) =>
  ATTRIBUTE_BEFORE_BRACE.test(masked.slice(Math.max(0, brace - 80), brace)) ? true : undefined,
);

/**
 * Whether `offset` is inside a JSX attribute value (`onClick={() => { ... }}`, `render={...}`): an open `{`
 * that directly follows `name=`. Used so that a handler passed as a prop is not read as nested callbacks.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the statement
 * @returns `true` inside an attribute container
 */
export function insideJsxAttribute(masked: string, offset: number): boolean {
  return insideAttributeBrace(masked, offset) ?? false;
}

/** The end of a header whose brace opens a block of statements without being a function: `if (x)`, `else`, `try`. */
const BLOCK_HEADER_END = /(?:\)|=>|(?:^|[^\w$.])(?:else|try|finally|do))$/;

/**
 * Whether a statement can start at `offset`: at module level, or directly inside the braces of a block or a function
 * body. Not inside `(...)` or `[...]` (`for (;;)`, arguments), nor inside an object, type, class body or JSX container.
 *
 * @param masked - Source with strings, comments and JSX text masked
 * @param offset - Character offset of the statement
 * @returns `true` when a statement can stand there
 */
export function isStatementPosition(masked: string, offset: number): boolean {
  const open = anyBrackets(masked).innermost(offset);
  if (open === -1) return true;
  if (masked.charAt(open) !== "{") return false;
  return functionBodyKind(masked, open) !== undefined || BLOCK_HEADER_END.test(masked.slice(Math.max(0, open - HEADER_CHARS), open).trimEnd());
}
