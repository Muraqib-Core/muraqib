/**
 * Where a `.then(` expression sits: is its promise handed on (returned, awaited, assigned, passed as an
 * argument, used as an object property value) or is it a statement of its own that nobody handles?
 * Works on source whose strings and comments are already masked (see `maskLiteralsAndComments`).
 */

import { memoPerSource } from "./source-index.js";

/** How far back from `.then(` the statement start is searched; beyond it the chain is judged as a statement. A promise chain of a long route handler or a `return` several hundred lines up still fits. */
const MAX_LOOKBACK = 30_000;

const CLOSERS = ")]}";

/** `return`, `await`, `yield`, `throw`, `void` or `export default` at the start of the statement: the promise is consumed or deliberately dropped. */
const CONSUMING_KEYWORD = /^(?:return|await|yield|throw|void|export\s+default)\b/;

/** `key:` or `"key":` at the start of the text after a `{`: an object literal property, so the value is passed on. */
const PROPERTY_VALUE = /^(?:[A-Za-z_$][\w$]*|\[[^\]]*\])\s*:(?!:)|^(?:\.\.\.)/;

function isAssignmentAt(text: string, index: number): boolean {
  const next = text.charAt(index + 1);
  const before = text.charAt(index - 1);
  return next !== "=" && next !== ">" && !"=!<>".includes(before);
}

/** True when `text` has an assignment (`=`, `+=`, ...) outside brackets. */
function hasTopLevelAssignment(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if ("([{".includes(ch)) depth++;
    else if (CLOSERS.includes(ch)) depth--;
    else if (depth === 0 && ch === "=" && isAssignmentAt(text, i)) return true;
  }
  return false;
}

/**
 * Whether the promise produced by the chain that contains the `.then(` at `thenIndex` is consumed by
 * the surrounding code, so a missing `.catch()` there is the caller's business, not this statement's.
 *
 * - inside the parentheses or brackets of another call or array: passed as an argument;
 * - the statement starts with `return`, `await`, `yield`, `throw` or `void`;
 * - the statement assigns it (`const p = load().then(a)`, `x = ...`, `export default ...`);
 * - the value of an object property.
 *
 * @param masked - Source with strings and comments masked
 * @param thenIndex - Index of the `.then(` in `masked`
 * @returns `true` when the chain's promise is handed on
 */
export function chainIsConsumed(masked: string, thenIndex: number): boolean {
  let depth = 0;
  const limit = Math.max(0, thenIndex - MAX_LOOKBACK);
  for (let i = thenIndex - 1; i >= limit; i--) {
    const ch = masked.charAt(i);
    if (CLOSERS.includes(ch)) {
      depth++;
    } else if (ch === "(" || ch === "[") {
      if (depth === 0) return true;
      depth--;
    } else if (ch === "{") {
      if (depth === 0) return startsConsumed(masked.slice(i + 1, thenIndex), true);
      depth--;
    } else if (ch === ";" && depth === 0) {
      return startsConsumed(masked.slice(i + 1, thenIndex), false);
    } else if (ch === "\n" && depth === 0 && isStatementBreak(masked, i, thenIndex)) {
      return startsConsumed(masked.slice(i + 1, thenIndex), false);
    }
  }
  return limit === 0 ? startsConsumed(masked.slice(0, thenIndex), false) : false;
}

/** The previous line ends in an operator, comma, opener or keyword: the expression goes on, so the newline is not a statement break. */
const CONTINUES_AFTER = /(?:[=(,?:|&+\-<>!{[]|\b(?:return|await|void|yield|throw|else|typeof|new|in|of))$/;

/** A newline outside brackets ends the statement (code without semicolons) unless the next line continues it (`.then(`, `?.`) or this one cannot end yet. */
function isStatementBreak(masked: string, newline: number, thenIndex: number): boolean {
  const next = masked.slice(newline + 1, thenIndex).trimStart();
  if (next.length === 0 || next.startsWith(".") || next.startsWith("?.")) return false;
  // A line that opens with `:` or a conditional `?` continues the expression above it (the arms of a ternary).
  if (next.startsWith(":") || (next.startsWith("?") && !next.startsWith("??"))) return false;
  const lineBefore = masked.slice(Math.max(0, newline - 400), newline).trimEnd();
  return lineBefore.length > 0 && !CONTINUES_AFTER.test(lineBefore);
}

/** `if (cond) return`, `else if (...) return`, `while (...) throw`: a control header whose one-line body consumes the promise. */
const CONTROL_THEN_CONSUMING = /^(?:else\s+)?(?:if|while|for)\s*\([^]*\)\s*(?:return|await|throw|yield)\b/;

function startsConsumed(prefix: string, afterBrace: boolean): boolean {
  const text = prefix.trim();
  if (CONSUMING_KEYWORD.test(text) || CONTROL_THEN_CONSUMING.test(text)) return true;
  // An arrow function's expression body (`load: () => load().then(...)`) is its return value.
  if (text.endsWith("=>")) return true;
  if (afterBrace && PROPERTY_VALUE.test(text)) return true;
  return hasTopLevelAssignment(text);
}

/** How far back a chain's earlier call is searched for its opening parenthesis. */
const CONTINUATION_LOOKBACK = 20_000;

/**
 * Whether the `.then(` at `thenIndex` directly continues an earlier `.then(...)` of the same chain
 * (`a.then(f, g)\n  .then(h)`). The chain is judged once, at its first `.then(`, which reads on to the end of
 * the chain; judging every later `.then(` again ignores a handler given earlier and reports the same chain twice.
 *
 * @param masked - Source with strings and comments masked
 * @param thenIndex - Index of the `.then(` in `masked`
 * @returns `true` when the text right before it is the closing parenthesis of another `.then(...)` call
 */
export function continuesThenChain(masked: string, thenIndex: number): boolean {
  let end = thenIndex - 1;
  while (end >= 0 && /\s/.test(masked.charAt(end))) end--;
  if (masked.charAt(end) !== ")") return false;
  let depth = 0;
  for (let i = end; i >= Math.max(0, end - CONTINUATION_LOOKBACK); i--) {
    const ch = masked.charAt(i);
    if (ch === ")") depth++;
    else if (ch === "(" && --depth === 0) return /\.\s*then\s*$/.test(masked.slice(Math.max(0, i - 20), i));
  }
  return false;
}

/**
 * Whether the `.then(` at `thenIndex` is attached to `Promise.resolve()`: a microtask used to defer work, whose
 * callback is plain code that nobody awaits. The promise is already settled and nothing in it can be retried or caught.
 *
 * @param masked - Source with strings and comments masked
 * @param thenIndex - Index of the `.then(` in `masked`
 * @returns `true` right after `Promise.resolve()`; `Promise.resolve(value)` may hold a rejected promise and is not matched
 */
export function isMicrotaskDeferral(masked: string, thenIndex: number): boolean {
  return /\bPromise\s*\.\s*resolve\s*\(\s*\)\s*$/.test(masked.slice(Math.max(0, thenIndex - 80), thenIndex));
}

/** Escapes `text` for use inside a regular expression. */
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the file assigns `receiver` a `new Promise` without a `reject` parameter; one search per name and file. */
const settlesOnlyByResolving = memoPerSource((masked, receiver: string) => {
  const executor = "(?:async\\s+)?(?:\\(\\s*\\w+\\s*\\)\\s*=>|\\w+\\s*=>|function\\s*\\w*\\s*\\(\\s*\\w+\\s*\\))";
  return new RegExp(`(?<![\\w$.])${escapeRegExp(receiver)}\\s*=\\s*new\\s+Promise\\s*\\(\\s*${executor}`).test(masked);
});

/**
 * Whether the `.then(` at `thenIndex` hangs on a promise that has no way to reject: a variable or property of the
 * same file that is assigned `new Promise((resolve) => ...)` with an executor that takes no `reject` parameter
 * (`const closing = new Promise((resolve) => ...)`, `this.ready = new Promise(function (resolve) { ... })`).
 * Nothing has to be caught there, so a missing `.catch()` is not a bug.
 *
 * @param masked - Source with strings and comments masked
 * @param thenIndex - Index of the `.then(` in `masked`
 * @returns `true` when the receiver is such a promise
 */
export function receiverCannotReject(masked: string, thenIndex: number): boolean {
  const receiver = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*$/.exec(masked.slice(Math.max(0, thenIndex - 120), thenIndex))?.[1];
  if (receiver === undefined) return false;
  return settlesOnlyByResolving(masked, receiver);
}

/**
 * Whether the `.then(` at `thenIndex` belongs to a Cypress or Protractor command chain (`cy.window().then(...)`,
 * `browser.get(url).then(...)`). Those commands are enqueued, not promises, and report failures through the runner.
 *
 * @param masked - Source with strings and comments masked
 * @param thenIndex - Index of the `.then(` in `masked`
 * @returns `true` when the statement the `.then(` is in starts from `cy` or `browser`
 */
export function isTestRunnerCommandChain(masked: string, thenIndex: number): boolean {
  const before = masked.slice(Math.max(0, thenIndex - 400), thenIndex);
  const statement = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("}")) + 1);
  return /(?<![\w$.])(?:cy|browser)\s*\./.test(statement);
}
