import { CLOSERS, OPENERS, lineStartOffset, scanStatementEnd } from "./statement-scan.js";

/**
 * Repair of a promise chain that nobody handles: `fetch(url).then(r => r.json()).then(setData);`.
 *
 * The only edit is appending a `.catch(...)` that logs the error to the end of the chain. It is made when the
 * chain is a statement of its own, so nobody else receives the promise and the rejection would be unhandled.
 * Every other shape (returned, awaited, assigned, an argument, part of a ternary or a logical expression, the
 * body of an arrow function, a chain that already handles a rejection in part) is reported with the reason and
 * left alone.
 *
 * Works on source whose strings, template text and comments are masked, so nothing inside them is read as code.
 */

/**
 * The appended handler: visible (the error is logged), never silent.
 *
 * @param typed - False for plain JavaScript, where the parameter has no type annotation
 * @param method - The console method the project's lint allows
 * @returns The `.catch(...)` text
 */
export function catchSuffix(typed: boolean, method: "error" | "warn"): string {
  return `.catch((error${typed ? ": unknown" : ""}) => { console.${method}(error); })`;
}

/** The handler where `console.error` is allowed, for TypeScript files. */
export const CATCH_SUFFIX = catchSuffix(true, "error");

/** The same handler for plain JavaScript files (`.jsx`, `.js`, `.mjs`, `.cjs`). */
export const JS_CATCH_SUFFIX = catchSuffix(false, "error");

/** Extensions in which TypeScript syntax (`(error: unknown)`, `Promise<T>`) is a syntax error. */
export const PLAIN_JAVASCRIPT: ReadonlySet<string> = new Set(["js", "jsx", "mjs", "cjs"]);

/** `= {` (an object literal or a JSX attribute value) but not `=> {` (an arrow function body) and not `== {`. */
const AFTER_EQUALS = /(?:^|[^=!<>])=\s*$/;
const LOOKBACK_FOR_EQUALS = 20;
/** How many characters of the previous line are read to see whether it can end a statement. */
const PREVIOUS_LINE_WINDOW = 400;

/** How far back from the issue line the start of the statement is searched. A longer statement is left to the author. */
const MAX_LOOKBACK = 4000;

/** What {@link analyzeChain} decided about the statement at an issue line. */
export type ChainAnalysis =
  /** The statement is not a promise chain at all (no `.then`, `.catch` or `.finally` call at its top level). */
  | { kind: "none" }
  /** A chain that must not be touched, and why. */
  | { kind: "skip"; reason: string }
  /** Insert `text` at `offset`; `label` names the chain for the title of the fix (`fetch()`). */
  | { kind: "fix"; offset: number; text: string; label: string };

/** Words that start a statement which is not a plain call chain, even when a `(` follows (`return(x.then(a))`). */
const RESERVED = new Set([
  "return", "if", "for", "while", "switch", "catch", "with", "throw", "typeof", "void", "delete", "await", "yield", "new", "function", "class",
  "do", "else", "try", "finally", "in", "of", "instanceof", "const", "let", "var", "export", "case", "default", "async",
]);

/** Cypress commands look like promises (`cy.get().then()`) but have no `.catch`. */
const NOT_A_PROMISE_HEAD = new Set(["cy"]);

/** The statement text with the inside of every bracket pair removed: `fetch(url).then(r => r.json())` becomes `fetch().then()`. */
function flatten(text: string): string {
  let depth = 0;
  let flat = "";
  for (const ch of text) {
    if (OPENERS.includes(ch)) {
      if (depth === 0) flat += ch;
      depth++;
    } else if (CLOSERS.includes(ch)) {
      depth--;
      if (depth === 0) flat += ch;
    } else if (depth === 0) {
      flat += ch;
    }
  }
  return flat;
}

/** Removes TypeScript type arguments (`axios.get<User>(url)`, `then<void>()`), innermost first. */
function withoutTypeArguments(flat: string): string {
  let current = flat;
  for (let previous = ""; previous !== current; ) {
    previous = current;
    current = current.replace(/<[^<>]*>/g, "");
  }
  return current;
}

/** A plain member / call / index chain: `a.b().c[]`, `this.x?.y()`, `load()!.then()`. Brackets are already emptied. */
const PLAIN_CHAIN = /^[A-Za-z_$][\w$]*(?:\s*\??\.\s*[#A-Za-z_$][\w$]*|\s*!|\s*\?\.\s*\(\)|\s*\(\)|\s*\[\])*$/;
const CHAIN_CALL = /\.\s*(?:then|catch|finally)\s*\(\)/;
const ENDS_IN_THEN_OR_FINALLY = /\.\s*(?:then|finally)\s*\(\)$/;
const HAS_CATCH = /\.\s*catch\s*\(\)/;

/** Whether the arguments of a top-level `.then(` have a comma at their own level: `then(onFulfilled, onRejected)`. */
function hasTwoArgumentThen(text: string): boolean {
  const then = /\.\s*then\s*\(/g;
  for (let match = then.exec(text); match !== null; match = then.exec(text)) {
    const open = match.index + match[0].length - 1;
    if (depthAt(text, open) !== 0) continue;
    let depth = 0;
    for (let i = open; i < text.length; i++) {
      const ch = text.charAt(i);
      if (OPENERS.includes(ch)) depth++;
      else if (CLOSERS.includes(ch)) {
        depth--;
        if (depth === 0) break;
      } else if (ch === "," && depth === 1) return true;
    }
  }
  return false;
}

/** Bracket depth of `index` inside `text`. */
function depthAt(text: string, index: number): number {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    const ch = text.charAt(i);
    if (OPENERS.includes(ch)) depth++;
    else if (CLOSERS.includes(ch)) depth--;
  }
  return depth;
}

function isAssignmentAt(text: string, index: number): boolean {
  const next = text.charAt(index + 1);
  return next !== "=" && next !== ">" && !"=!<>".includes(text.charAt(index - 1));
}

/** Operators at the top level of the statement that make the chain a part of a larger expression. */
function operatorReason(text: string): string | undefined {
  const flat = flatten(text);
  if (/^(?:return|await|yield|throw|void)\b/.test(flat)) return "the chain is returned, awaited or deliberately dropped (return, await, yield, throw or void)";
  if (flat.includes("=>")) return "the chain is the body of an arrow function, so its promise is returned to the caller";
  for (let i = 0; i < flat.length; i++) {
    if (flat.charAt(i) === "=" && isAssignmentAt(flat, i)) return "the promise is assigned to a variable, so whoever uses it should handle the rejection";
  }
  if (/&&|\|\||\?\?|\?(?!\.)|:/.test(flat)) return "the chain is part of a ternary or logical expression, so it is not a statement of its own";
  return undefined;
}

/** Why a flattened statement is not a plain promise call chain, or undefined when it is one. */
function shapeReason(text: string): string | undefined {
  const reason = operatorReason(text);
  if (reason !== undefined) return reason;
  const flat = withoutTypeArguments(flatten(text)).trim();
  const head = /^[A-Za-z_$][\w$]*/.exec(flat)?.[0] ?? "";
  if (RESERVED.has(head) || !PLAIN_CHAIN.test(flat)) return "the statement is not a plain promise call chain (it is part of a larger expression)";
  if (NOT_A_PROMISE_HEAD.has(head)) return "Cypress commands are not promises: they have no .catch()";
  return undefined;
}

/**
 * A call to `done`, `cb`, `callback`, `next`, `resolve` or `reject` inside the chain: something waits to be told the
 * result (`pool.afterCreate`, an Express `next`, a `new Promise` executor), also when called through a cast
 * (`(resolve as Resolver)(value)`). Not `it.next()` or `obj.callback()`.
 */
const COMPLETION_CALLBACK = /(?<![\w$.])(?:(?:done|cb|callback|next|resolve|reject)\s*\(|(?:resolve|reject)(?:\s+as\s|!\s*\)))/;

/** Why the chain is better left alone although it is a plain statement, or undefined. */
function handlingReason(text: string): string | undefined {
  const flat = withoutTypeArguments(flatten(text));
  if (HAS_CATCH.test(flat) || hasTwoArgumentThen(text)) return "the chain already handles a rejection in part (.catch or a two-argument .then); decide where the final handler belongs";
  if (COMPLETION_CALLBACK.test(text)) return "the chain calls a completion callback (done, cb, callback, next, resolve, reject): a log-only .catch() would leave it waiting forever, so pass the error to it by hand";
  if (!ENDS_IN_THEN_OR_FINALLY.test(flat.trim())) return "the chain does not end in .then or .finally";
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Finding the statement
// ---------------------------------------------------------------------------------------------

/** The previous line ends in an operator, comma, opener or keyword: the expression goes on, so the newline is not a statement break. */
const CONTINUES_AFTER = /(?:[=(,?:|&+\-<>!{[]|\b(?:return|await|void|yield|throw|else|typeof|new|in|of))$/;

/** A newline outside brackets ends the statement unless the next line continues it (`.then(`, `?.`) or this one cannot end yet. Same rule as the audit. */
function isStatementBreak(masked: string, newline: number, position: number): boolean {
  const next = masked.slice(newline + 1, position).trimStart();
  if (next.length === 0 || next.startsWith(".") || next.startsWith("?.")) return false;
  const lineBefore = masked.slice(Math.max(0, newline - PREVIOUS_LINE_WINDOW), newline).trimEnd();
  return lineBefore.length > 0 && !CONTINUES_AFTER.test(lineBefore);
}

/** Start of the statement that contains `position`, or a reason when it is nested in an argument or an object / JSX value. */
function findStatementStart(masked: string, position: number): number | string {
  let depth = 0;
  const limit = Math.max(0, position - MAX_LOOKBACK);
  for (let i = position - 1; i >= limit; i--) {
    const ch = masked.charAt(i);
    if (CLOSERS.includes(ch)) depth++;
    else if (ch === "(" || ch === "[") {
      if (depth === 0) return "the chain is an argument of another call, so the caller handles the rejection";
      depth--;
    } else if (ch === "{") {
      if (depth === 0) return AFTER_EQUALS.test(masked.slice(Math.max(0, i - LOOKBACK_FOR_EQUALS), i)) ? "the chain is a value inside an object literal or a JSX attribute" : i + 1;
      depth--;
    } else if (ch === ";" && depth === 0) return i + 1;
    else if (ch === "\n" && depth === 0 && isStatementBreak(masked, i, position)) return i + 1;
  }
  return limit === 0 ? 0 : "the statement is too long to be located safely";
}

/**
 * Where the search for the statement starts on `line`: the first `.then(` of the line (the audit reports a chain on
 * the line of its `.then(`, which may sit in the middle of `function f() { load().then(use) }`), else the first
 * character that is not blank. -1 for a blank line or a line past the end.
 */
function anchorOffset(masked: string, line: number): number {
  const start = lineStartOffset(masked, line);
  if (start === -1) return -1;
  const end = masked.indexOf("\n", start);
  const text = masked.slice(start, end === -1 ? masked.length : end);
  if (text.trim().length === 0) return -1;
  const then = text.indexOf(".then(");
  return start + (then === -1 ? text.length - text.trimStart().length : then);
}

// ---------------------------------------------------------------------------------------------
// The edit
// ---------------------------------------------------------------------------------------------

/** The line break used near `offset`: `\r\n` when the line that follows it ends that way (or the file does throughout). */
function lineBreakNear(source: string, offset: number): string {
  const next = source.indexOf("\n", offset);
  if (next > 0) return source.charAt(next - 1) === "\r" ? "\r\n" : "\n";
  return source.includes("\r\n") ? "\r\n" : "\n";
}

/**
 * Where and what to insert. A chain written one call per line gets the handler on a line of its own, indented like
 * the call before it; any other chain gets it right after the last `)`. The `;` and a trailing comment stay where they were.
 */
function appendTo(source: string, end: number, text: string, suffix: string): { offset: number; text: string } {
  const lineStart = source.lastIndexOf("\n", end - 1) + 1;
  const lastLine = source.slice(lineStart, end);
  const multiLine = source.slice(0, end).lastIndexOf("\n") >= 0 && text.includes("\n");
  if (multiLine && /^[ \t]*\./.test(lastLine)) {
    const indent = /^[ \t]*/.exec(lastLine)?.[0] ?? "";
    return { offset: end, text: `${lineBreakNear(source, end)}${indent}${suffix}` };
  }
  return { offset: end, text: suffix };
}

/** `fetch()` for `fetch(url).then(...)`, `axios.get()` for `axios.get(url).then(...)`. */
function labelOf(text: string): string {
  return `${/^[A-Za-z_$][\w$.]*/.exec(text)?.[0] ?? "call"}()`;
}

/**
 * Decides what to do about the statement that contains `line` (1-based).
 *
 * @param source - The file as read (CRLF kept)
 * @param masked - The same file with strings, template text and comments blanked (same length)
 * @param line - The line the audit reported
 * @param typed - False for plain JavaScript, where the handler has no type annotation
 * @param method - The console method the handler logs with
 * @returns `none` when the statement has no promise chain, `skip` with a reason for an unsafe shape, or the insertion
 */
export function analyzeChain(source: string, masked: string, line: number, typed: boolean, method: "error" | "warn" = "error"): ChainAnalysis {
  const token = anchorOffset(masked, line);
  if (token === -1) return { kind: "skip", reason: `no statement starts at line ${line}` };
  const start = findStatementStart(masked, token);
  if (typeof start === "string") return CHAIN_CALL.test(flatten(masked.slice(token, scanStatementEnd(masked, token)))) ? { kind: "skip", reason: start } : { kind: "none" };
  const from = start + Math.max(0, masked.slice(start).search(/\S/));
  const text = masked.slice(from, scanStatementEnd(masked, from)).trimEnd();
  if (!CHAIN_CALL.test(flatten(text))) return { kind: "none" };
  const end = from + text.length;
  if (end <= token) return { kind: "skip", reason: "the statement that holds the chain could not be located" };
  const reason = shapeReason(text) ?? handlingReason(text);
  if (reason !== undefined) return { kind: "skip", reason };
  const insertion = appendTo(source, end, text, catchSuffix(typed, method));
  return { kind: "fix", offset: insertion.offset, text: insertion.text, label: labelOf(text) };
}
