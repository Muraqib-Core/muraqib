import { maskLiteralsAndComments } from "../../../utils/code-mask.js";
import { isJavaScriptFamily } from "../../../utils/module-kind.js";
import { extensionOf } from "../../../utils/rule-extensions.js";
import type { AgentIssue } from "../../../agent/types.js";
import type { FixClass, PlanStep } from "../../types.js";
import type { ConsoleMethod } from "../console-rule.js";
import { linkRefusal, readIfExists } from "../project-copy.js";
import { PLAIN_JAVASCRIPT, analyzeChain, catchSuffix, type ChainAnalysis } from "./promise-chain.js";
import { CLOSERS, OPENERS, locateStatement, type Statement } from "./statement-scan.js";
import type { FixContext, FixDecision, Fixer, FixerResult, ProposedFix } from "../types.js";

/** The audit finding for a `.then()` chain that nobody handles. Its fix is a `.catch()` at the end of the chain. */
const THEN_CODE = "ASYNC_THEN_WITHOUT_CATCH";

/**
 * Why a finding in a `.js`, `.mjs` or `.cjs` file is left to the author. The audit reports promise chains there
 * (`ASYNC_THEN_WITHOUT_CATCH`), but the fixer has not been measured on plain JavaScript yet: whether a `.catch()` that
 * only logs is the right handler depends on the program (a script that should exit with an error code, a server that
 * should not start without its database), and nothing here can tell.
 */
const JAVASCRIPT_MANUAL = "JavaScript auto-fix not enabled yet: add the .catch() by hand";

/** v1 async-guard codes this fixer understands. */
const SUPPORTED_CODES: ReadonlySet<string> = new Set(["ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT", "ASYNC_THEN_WITHOUT_CATCH"]);

type FunctionKind = "function" | "arrow" | "method";

/** Why no `.catch()` is offered where the lint allows no console method: no other handler can be chosen for the author. */
const NO_CONSOLE_MANUAL = "the project's ESLint config forbids console (no-console) and no other error handler can be chosen for you: add a .catch() that reports the error through your own logger by hand";

/** The function whose body directly or indirectly contains the statement. */
interface FunctionInfo {
  kind: FunctionKind;
  isAsync: boolean;
  /** Header text (trimmed) and its offset in the source. */
  header: string;
  headerStart: number;
}

/** A replacement of `source.slice(start, end)` by `text`. */
interface TextEdit {
  start: number;
  end: number;
  text: string;
}

interface AsyncPlan {
  edits: TextEdit[];
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------
// Statement shape
// ---------------------------------------------------------------------------------------------

const CHAIN = /\.\s*(?:then|catch|finally)\s*\(/y;

function isAssignmentEquals(text: string, index: number): boolean {
  const next = text.charAt(index + 1);
  return next !== "=" && next !== ">" && !"=!<>".includes(text.charAt(index - 1));
}

/** Shape of the statement at nesting depth 0. */
function topLevelShape(text: string): { assignment: boolean; chain: boolean } {
  let depth = 0;
  let assignment = false;
  let chain = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (OPENERS.includes(ch)) depth++;
    else if (CLOSERS.includes(ch)) depth--;
    else if (depth === 0 && ch === "=" && isAssignmentEquals(text, i)) assignment = true;
    else if (depth === 0 && ch === ".") {
      CHAIN.lastIndex = i;
      if (CHAIN.test(text)) chain = true;
    }
  }
  return { assignment, chain };
}

/** A statement that opens a block or a declaration, not a call: `export function f() {`, `if (x) {`. */
const NOT_A_CALL_STATEMENT = /^(?:export|function|class|const|let|var|if|for|while|switch|do|try|else)\b/;

/**
 * Whether the line holds more than the one call that starts it (`{ save(); }`, `log(); save();`). A finding names a
 * line, not a column, so which call of such a line was reported is not known and the first one must not be edited.
 */
function sharesItsLine(masked: string, statement: Statement): boolean {
  const lineEnd = masked.indexOf("\n", statement.end);
  const rest = masked.slice(statement.end, lineEnd === -1 ? masked.length : lineEnd);
  return NOT_A_CALL_STATEMENT.test(masked.slice(statement.start, statement.end)) || !/^\s*;?\s*$/.test(rest);
}

/** `Promise.all(...)`, `allSettled`, `race`, `any`: a combined promise, whose handling is a design decision. */
const PROMISE_COMBINATOR = /^Promise\s*\.\s*(?:all|allSettled|race|any)\b/;

/** Why the statement must not be touched, or undefined when it is a plain bare call. */
function rejectReason(text: string): string | undefined {
  if (/^(?:await|return|void)\b/.test(text)) return "the statement already awaits, returns or voids the promise";
  if (PROMISE_COMBINATOR.test(text)) return "Promise.all/allSettled/race/any combines several promises: whether to await them (and what a rejection should do) is for you to decide";
  if (!/^[A-Za-z_$]/.test(text)) return "the statement does not start with a plain call";
  const shape = topLevelShape(text);
  if (shape.assignment) return "the promise is part of an assignment";
  if (shape.chain) return "the statement already has a .then/.catch/.finally chain";
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Enclosing function
// ---------------------------------------------------------------------------------------------

/** Index of the `{` that encloses `position`, or -1. */
function findEnclosingBrace(masked: string, position: number): number {
  let depth = 0;
  for (let i = position - 1; i >= 0; i--) {
    const ch = masked.charAt(i);
    if (ch === "}") depth++;
    else if (ch === "{") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** Start of the header that precedes the `{` at `open`: stops at `;`, an unmatched bracket or a top-level `,`. */
function headerStartOf(masked: string, open: number): number {
  let nest = 0;
  let angle = 0;
  for (let i = open - 1; i >= 0; i--) {
    const ch = masked.charAt(i);
    if (CLOSERS.includes(ch)) {
      if (ch === "}" && nest === 0) return i + 1;
      nest++;
    } else if (OPENERS.includes(ch)) {
      if (nest === 0) return i + 1;
      nest--;
    } else if (nest === 0) {
      if (ch === ";" || (ch === "," && angle === 0)) return i + 1;
      if (ch === ">" && masked.charAt(i - 1) !== "=") angle++;
      else if (ch === "<" && angle > 0) angle--;
    }
  }
  return 0;
}

const NON_FUNCTION_BLOCK = /^(?:if|for|while|switch|catch|with|else|try|finally|do|class|interface|namespace|module|enum|declare|abstract\s+class|export\s+(?:default\s+)?(?:abstract\s+)?(?:class|interface|namespace|enum))\b/;
const METHOD = /^((?:(?:public|private|protected|static|override|abstract|get|set)\s+)*)(async\s+)?(\*\s*)?((?:[A-Za-z_$][\w$]*|\[[^\]]*\]))\s*(<[^]*>)?\s*\([^]*\)\s*(?::[^]*)?$/;
const ASYNC_ARROW = /(?:^|[^\w$.])async\s*(?:<[^]*>\s*)?(?:\(|[A-Za-z_$][\w$]*\s*=>)/;

function classifyHeader(masked: string, open: number): FunctionInfo | undefined {
  const start = headerStartOf(masked, open);
  const raw = masked.slice(start, open);
  const header = raw.trim();
  if (header.length === 0) return undefined;
  const headerStart = start + (raw.length - raw.trimStart().length);
  if (NON_FUNCTION_BLOCK.test(header.replace(/^(?:else\s+)+(?=\S)/, ""))) return undefined;
  if (/\bfunction\b/.test(header)) return { kind: "function", isAsync: /\basync\s+function\b/.test(header), header, headerStart };
  if (header.endsWith("=>")) return { kind: "arrow", isAsync: ASYNC_ARROW.test(header), header, headerStart };
  const method = METHOD.exec(header);
  if (method !== null) return { kind: "method", isAsync: method[2] !== undefined, header, headerStart };
  return undefined;
}

/** Nearest enclosing function, skipping if/for/try/... blocks, classes and object literals. */
function findEnclosingFunction(masked: string, position: number): FunctionInfo | undefined {
  let cursor = position;
  for (;;) {
    const open = findEnclosingBrace(masked, cursor);
    if (open === -1) return undefined;
    const info = classifyHeader(masked, open);
    if (info !== undefined) return info;
    cursor = open;
  }
}

// ---------------------------------------------------------------------------------------------
// Making the enclosing function async
// ---------------------------------------------------------------------------------------------

const FUNCTION_PREFIX = /^(?:export\s+(?:default\s+)?)?(?:(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*)?(?=function\b)/;
const ARROW_PREFIX = /^(?:export\s+)?(?:(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*|(?:(?:public|private|protected|static|readonly)\s+)*[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*)(?=(?:<[^]*>\s*)?\(|[A-Za-z_$][\w$]*\s*=>)/;

/** Offset in the header where `async ` goes, or a reason it cannot be edited safely. */
function asyncInsertOffset(fn: FunctionInfo): number | string {
  if (fn.kind === "function") {
    const prefix = FUNCTION_PREFIX.exec(fn.header);
    if (prefix === null) return "the enclosing function is a callback or function expression, not a declaration";
    if (/^function\s*\*/.test(fn.header.slice(prefix[0].length))) return "the enclosing function is a generator";
    return prefix[0].length;
  }
  if (fn.kind === "arrow") {
    const prefix = ARROW_PREFIX.exec(fn.header);
    return prefix === null ? "the enclosing arrow function is a callback or has a header that cannot be edited safely" : prefix[0].length;
  }
  const method = METHOD.exec(fn.header);
  if (method === null) return "the enclosing method header cannot be edited safely";
  if (/\b(?:get|set)\b/.test(method[1] ?? "")) return "the enclosing function is a getter or setter";
  if (method[3] !== undefined) return "the enclosing method is a generator";
  if (method[4] === "constructor") return "the enclosing function is a constructor";
  return (method[1] ?? "").length;
}

/** Index of the bracket closing the one at `open`, or -1. The `>` of `=>` is not a closer. */
function matchingClose(text: string, open: number): number {
  const opener = text.charAt(open);
  const closer = opener === "(" ? ")" : ">";
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === opener) depth++;
    else if (ch === closer && !(closer === ">" && text.charAt(i - 1) === "=") && --depth === 0) return i;
  }
  return -1;
}

/** Offset (in the header) of the `)` closing the parameter list, or -1 when there is none (`x =>`). */
function paramsClose(header: string, from: number): number {
  let open = from;
  while (open < header.length && !"(<".includes(header.charAt(open))) open++;
  if (header.charAt(open) === "<") {
    const generics = matchingClose(header, open);
    if (generics === -1) return -1;
    open = header.indexOf("(", generics);
  }
  return open === -1 || open >= header.length ? -1 : matchingClose(header, open);
}

const TYPED_TAIL = /^(\s*:\s*)([^]*?)(\s*(?:=>)?\s*)$/;

/** `T` becomes `Promise<T>`. Returns a reason when the annotation cannot be wrapped safely. */
function returnTypeEdit(source: string, fn: FunctionInfo, from: number): TextEdit | string | undefined {
  const close = paramsClose(fn.header, from);
  if (close === -1) return undefined;
  const tail = TYPED_TAIL.exec(fn.header.slice(close + 1));
  if (tail === null) return undefined;
  const type = tail[2] ?? "";
  if (type.length === 0 || /^Promise\s*</.test(type)) return undefined;
  if (/=>|\{| is |^asserts /.test(type)) return "the enclosing function has a return type that cannot be wrapped in Promise<> safely";
  const start = fn.headerStart + close + 1 + (tail[1] ?? "").length;
  return { start, end: start + type.length, text: `Promise<${source.slice(start, start + type.length)}>` };
}

function functionName(header: string): string {
  const match = /function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)|^(?:\w+\s+)*([A-Za-z_$][\w$]*)\s*[(=<]/.exec(header);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "the enclosing function";
}

/** Edits that make the enclosing function async (including its return type), or a skip reason. */
function planAsync(source: string, fn: FunctionInfo): AsyncPlan | string {
  const offset = asyncInsertOffset(fn);
  if (typeof offset === "string") return offset;
  const at = fn.headerStart + offset;
  const edits: TextEdit[] = [{ start: at, end: at, text: "async " }];
  const warnings = [`Callers of ${functionName(fn.header)} now receive a Promise and may need awaiting.`];
  const returnType = returnTypeEdit(source, fn, offset);
  if (typeof returnType === "string") return returnType;
  if (returnType !== undefined) {
    edits.push(returnType);
    warnings.push("The return type annotation was wrapped in Promise<>.");
  }
  return { edits, warnings };
}

// ---------------------------------------------------------------------------------------------
// Fix assembly
// ---------------------------------------------------------------------------------------------

function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  let result = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

function callName(text: string): string {
  return `${/^[A-Za-z_$][\w$.]*/.exec(text)?.[0] ?? "call"}()`;
}

function skip(step: PlanStep, reason: string): FixerResult {
  return { kind: "skip", issueId: step.issueId, reason };
}

function makeFix(step: PlanStep, file: string, title: string, content: string, warnings: string[]): FixerResult {
  const fix: ProposedFix = {
    id: `floating-promise|${title}`,
    fixClass: "floating-promise",
    title,
    resolves: [step.issueId],
    edits: [{ file, content }],
    warnings,
    removesSecret: false,
  };
  return { kind: "fix", fix };
}

/** Everything known about one step after reading its file. */
interface StepContext {
  step: PlanStep;
  file: string;
  line: number;
  source: string;
  statement: Statement;
  text: string;
  fn: FunctionInfo | undefined;
  /** Whether the fix may use TypeScript syntax: false in plain JavaScript files (`.jsx`, `.js`, `.mjs`, `.cjs`). */
  typed: boolean;
  /** What a logging handler may call here. */
  log: ConsoleMethod;
}

/** A callback that React calls itself, so its body must not become async: `useEffect(() => { ... })`. */
const HOOK_CALLBACK = /\buse[A-Z][\w$]*\s*\(\s*$/;
/** A handler passed as a JSX prop: `onClick={() => { ... }}`. */
const JSX_PROP_CALLBACK = /[A-Za-z_][\w:-]*\s*=\s*\{\s*$/;

/**
 * Why a call inside a React callback is left to the author, or undefined. Outside `.ts` files the fixer never makes
 * a hook callback (`useEffect`, `useCallback`, ...) or a JSX prop handler async (React ignores an effect's promise
 * and a handler's rejection goes nowhere) and does not guess a `.catch()` for it: those findings stay manual.
 */
function reactCallbackReason(sc: StepContext): string | undefined {
  if (sc.fn === undefined || extensionOf(sc.file) === "ts") return undefined;
  const before = sc.source.slice(Math.max(0, sc.fn.headerStart - 80), sc.fn.headerStart);
  if (HOOK_CALLBACK.test(before)) return `the call is inside a React hook callback (useEffect, useCallback, ...), which must not be made async and cannot use await; handle the promise by hand: write \`void ${callName(sc.text)}\` to start it on purpose or add a .catch()`;
  if (JSX_PROP_CALLBACK.test(before)) return "the call is inside a JSX prop handler; make the handler async or add a .catch() by hand";
  return undefined;
}

/** Whether the statement sits directly in a callback that a React hook calls (`useEffect(() => { ... })`), which must not become async. */
function insideHookCallback(sc: StepContext): boolean {
  if (sc.fn === undefined) return false;
  return HOOK_CALLBACK.test(sc.source.slice(Math.max(0, sc.fn.headerStart - 80), sc.fn.headerStart));
}

function makeDecision(sc: StepContext): FixerResult {
  const topLevel = sc.fn === undefined;
  const name = callName(sc.text);
  const hook = insideHookCallback(sc);
  const options = [
    ...(hook ? [] : [{ key: "async", label: "Make the enclosing function async and await the call (callers then receive a Promise)" }]),
    ...(sc.typed && sc.log !== "forbidden" ? [{ key: "catch", label: "Keep the function synchronous and append .catch() that logs the error" }] : []),
    { key: "void", label: `Write \`void ${callName(sc.text)}\`: fire and forget on purpose (a rejection is still not handled)` },
  ];
  const noCatch = sc.typed && sc.log === "forbidden" ? ` No catch option: ${NO_CONSOLE_MANUAL}.` : "";
  const decision: FixDecision = {
    issueId: sc.step.issueId,
    question: (topLevel
      ? `${name} at ${sc.file}:${sc.line} is at module top level. Top-level await needs an ES module, so how should the rejection be handled?`
      : `${name} at ${sc.file}:${sc.line} is not inside an async function. How should the promise be handled?`) + noCatch,
    options: topLevel ? options.filter((option) => option.key !== "async") : options,
  };
  return { kind: "decision", decision };
}

function proposeAwait(sc: StepContext, extra: AsyncPlan = { edits: [], warnings: [] }): FixerResult {
  const awaitEdit: TextEdit = { start: sc.statement.start, end: sc.statement.start, text: "await " };
  const prefix = extra.edits.length > 0 ? `Make ${functionName(sc.fn?.header ?? "")} async and add await to` : "Add await to";
  const title = `${prefix} ${callName(sc.text)} in ${sc.file}:${sc.line}`;
  return makeFix(sc.step, sc.file, title, applyTextEdits(sc.source, [awaitEdit, ...extra.edits]), extra.warnings);
}

const VOID_WARNING = "`void` only states that the result is ignored on purpose. If the promise rejects the error is still unhandled: use it for work whose failure does not matter, otherwise choose async or catch.";

function proposeVoid(sc: StepContext): FixerResult {
  const edit: TextEdit = { start: sc.statement.start, end: sc.statement.start, text: "void " };
  const title = `Write void before ${callName(sc.text)} in ${sc.file}:${sc.line}`;
  return makeFix(sc.step, sc.file, title, applyTextEdits(sc.source, [edit]), [VOID_WARNING]);
}

function proposeCatch(sc: StepContext): FixerResult {
  if (sc.source.slice(sc.statement.start, sc.statement.end).includes("\n")) {
    return skip(sc.step, "a multi-line statement cannot be given a .catch() that the audit recognises; add it by hand");
  }
  if (sc.log === "forbidden") return skip(sc.step, NO_CONSOLE_MANUAL);
  const edit: TextEdit = { start: sc.statement.end, end: sc.statement.end, text: catchSuffix(true, sc.log) };
  const title = `Add .catch() to ${callName(sc.text)} in ${sc.file}:${sc.line}`;
  return makeFix(sc.step, sc.file, title, applyTextEdits(sc.source, [edit]), []);
}

function proposeAsyncChoice(sc: StepContext): FixerResult {
  if (sc.fn === undefined) return skip(sc.step, "there is no enclosing function to make async (module top level)");
  const plan = planAsync(sc.source, sc.fn);
  if (typeof plan === "string") return skip(sc.step, plan);
  return proposeAwait(sc, plan);
}

function proposeSynchronous(sc: StepContext, choices: ReadonlyMap<string, string>): FixerResult {
  const choice = choices.get(sc.step.issueId);
  if (choice === undefined) return makeDecision(sc);
  if (choice === "async") return insideHookCallback(sc) ? skip(sc.step, "the call is inside a React hook callback, which must not be made async and cannot use await; choose void or catch") : proposeAsyncChoice(sc);
  if (choice === "catch") return sc.typed ? proposeCatch(sc) : skip(sc.step, "the .catch() fix for a call is not offered in a plain JavaScript file; add it by hand");
  if (choice === "void") return proposeVoid(sc);
  return skip(sc.step, `unknown choice "${choice}" (valid: async, catch, void)`);
}

function buildContext(step: PlanStep, projectRoot: string, consoleMethod: FixContext["consoleMethod"]): StepContext | FixerResult {
  if (!SUPPORTED_CODES.has(step.code)) return skip(step, `${step.code} is not handled by the floating-promise fixer`);
  if (step.file === undefined || step.line === undefined) return skip(step, "the issue has no file or line");
  let source: string | undefined;
  try {
    source = readIfExists(projectRoot, step.file);
  } catch (error) {
    // Says why, for instance that the path goes through a symbolic link.
    return skip(step, error instanceof Error ? error.message : `cannot read ${step.file}`);
  }
  if (source === undefined) return skip(step, `${step.file} does not exist`);
  const masked = maskLiteralsAndComments(source);
  const statement = locateStatement(masked, step.line);
  if (statement === undefined) return skip(step, `no statement starts at ${step.file}:${step.line}`);
  const text = masked.slice(statement.start, statement.end);
  const reason = sharesItsLine(masked, statement) ? "the call shares its line with other code; put it on its own line or fix it by hand" : rejectReason(text);
  if (reason !== undefined) return skip(step, reason);
  const typed = !PLAIN_JAVASCRIPT.has(extensionOf(step.file));
  const log = consoleMethod?.(step.file) ?? "error";
  return { step, file: step.file, line: step.line, source, statement, text, fn: findEnclosingFunction(masked, statement.start), typed, log };
}

function isResult(value: StepContext | FixerResult): value is FixerResult {
  return "kind" in value;
}

// ---------------------------------------------------------------------------------------------
// Promise chains (`fetch(url).then(a).then(b);`)
// ---------------------------------------------------------------------------------------------

/** The last file that was masked: the planner asks about every issue of a file in a row. */
let lastMasked: { source: string; masked: string } | undefined;

function maskedOf(source: string): string {
  if (lastMasked?.source !== source) lastMasked = { source, masked: maskLiteralsAndComments(source) };
  return lastMasked.masked;
}

/** What the chain at `step.line` needs, or undefined when the file cannot be read or the statement is not a chain (a floating call, the old path). */
function chainOutcome(code: string, file: string | undefined, line: number | undefined, projectRoot: string, method: "error" | "warn" = "error"): { analysis: ChainAnalysis; source: string } | undefined {
  if (file === undefined || line === undefined) return undefined;
  let source: string | undefined;
  try {
    source = readIfExists(projectRoot, file.split("\\").join("/"));
  } catch {
    return undefined;
  }
  if (source === undefined) return undefined;
  const analysis = analyzeChain(source, maskedOf(source), line, !PLAIN_JAVASCRIPT.has(extensionOf(file)), method);
  if (analysis.kind === "none" && code === THEN_CODE) return { analysis: { kind: "skip", reason: `the chain at ${file}:${line} is not a statement of its own (it is probably inside a larger expression)` }, source };
  return analysis.kind === "none" ? undefined : { analysis, source };
}

const chainWarning = (method: "error" | "warn"): string => `The rejection is now logged with console.${method} instead of being unhandled. A script or CLI no longer fails with an error code because of it; replace the handler if the failure must stop the program or be reported.`;

function proposeChain(step: PlanStep, projectRoot: string, consoleMethod: FixContext["consoleMethod"]): FixerResult | undefined {
  const refusal = step.file === undefined ? undefined : linkRefusal(projectRoot, step.file.split("\\").join("/"));
  if (refusal !== undefined) return skip(step, refusal);
  const log = (step.file === undefined ? undefined : consoleMethod?.(step.file)) ?? "error";
  const method = log === "warn" ? "warn" : "error";
  const outcome = chainOutcome(step.code, step.file, step.line, projectRoot, method);
  if (outcome === undefined) return step.code === THEN_CODE ? skip(step, step.file === undefined || step.line === undefined ? "the issue has no file or line" : `cannot read ${step.file}`) : undefined;
  const { analysis, source } = outcome;
  if (analysis.kind === "skip") return skip(step, analysis.reason);
  if (analysis.kind === "none") return undefined;
  if (log === "forbidden") return skip(step, NO_CONSOLE_MANUAL);
  const content = source.slice(0, analysis.offset) + analysis.text + source.slice(analysis.offset);
  return makeFix(step, step.file ?? "", `Add .catch() to the ${analysis.label} chain in ${step.file}:${step.line}`, content, [chainWarning(method)]);
}

/** Codes of `async-guard` that mean "a promise is created and neither awaited nor handled". */
const FLOATING_PROMISE_CODES: ReadonlySet<string> = new Set(["ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT", THEN_CODE]);

/** The audit message of a dropped `Promise.all(...)` and its siblings; those findings stay manual (see {@link PROMISE_COMBINATOR}). */
const PROMISE_COMBINATOR_FINDING = /^Missing await for Promise\./;

/**
 * Repairs `ASYNC_FLOATING_PROMISE` and `ASYNC_MISSING_AWAIT` findings: a bare call to `fetch`, to an async
 * function of the same file or of a relative import, or to `this.method()`, with or without arguments.
 * A dropped `Promise.all/allSettled/race/any` is not handled: it stays a manual step.
 *
 * - Statement inside an `async` function: inserts `await ` before the call.
 * - Anywhere else the fixer does not guess: it returns a decision (`async` makes the enclosing
 *   declared function async and awaits; `catch` appends a logging `.catch()`; `void` writes `void call()` to say the
 *   result is ignored on purpose, and warns that a rejection is still unhandled).
 * - In `.tsx`, `.mts` and `.cts` files the same applies, except that a call inside a React hook callback
 *   (`useEffect`, `useCallback`, ...) or a JSX prop handler is never touched: it is a manual step.
 * - In `.jsx` (plain JavaScript) the fixer emits no TypeScript syntax: `await` in an async function and
 *   making a declared function async are possible, the `.catch((error: unknown) => ...)` fix is not (manual).
 * - In `.js`, `.mjs` and `.cjs` nothing is changed: those findings stay manual with the reason "JavaScript auto-fix not
 *   enabled yet" (the audit reports a promise chain there, the fixer has not been measured on plain JavaScript).
 * - Where the project's ESLint forbids `console.error` (`no-console`), the handler uses `console.warn` if the rule
 *   allows it; if it allows neither, no `.catch()` is offered (manual, with the reason). No eslint-disable is written.
 * - A statement that already awaits/returns/voids the promise or assigns it is skipped.
 * - A `.then()` chain that is a statement of its own (`ASYNC_THEN_WITHOUT_CATCH`, and a floating `fetch(...).then(...)`)
 *   gets `.catch((error: unknown) => { console.error(error); })` at the end (no annotation in plain JavaScript): the
 *   error is logged, never swallowed. A chain that is returned, awaited, assigned, an argument, part of a ternary or
 *   logical expression, an arrow body or already handled in part (`.catch`, two-argument `.then`) is left alone, with
 *   the reason. A chain ending in `.finally()` gets the handler after it. See `promise-chain.ts`.
 *
 * Every step is computed from the original file on its own; the fix session re-plans after each applied fix.
 */
export class FloatingPromiseFixer implements Fixer {
  readonly fixClass: FixClass = "floating-promise";

  handles(issue: AgentIssue): boolean {
    return issue.module === "async-guard" && FLOATING_PROMISE_CODES.has(issue.code) && !PROMISE_COMBINATOR_FINDING.test(issue.message);
  }

  /**
   * Why a handled issue cannot be repaired automatically in this project, so the planner reports it as a manual
   * step with the reason. Only promise chains are screened: a `.then()` chain that is returned, awaited, assigned, an
   * argument, part of a larger expression or already handled in part. Everything else is left to {@link propose}.
   */
  screen(issue: AgentIssue, projectRoot: string): string | undefined {
    if (isJavaScriptFamily(issue.file ?? "")) return JAVASCRIPT_MANUAL;
    const outcome = chainOutcome(issue.code, issue.file, issue.line, projectRoot);
    return outcome?.analysis.kind === "skip" ? outcome.analysis.reason : undefined;
  }

  /**
   * Proposes an `await` (or a `.catch()` when the user chose it) for each floating promise.
   *
   * @param steps - Auto-fixable `floating-promise` plan steps
   * @param context - Project root and user choices for decisions
   * @returns Fixes, decisions to ask the user, or skips with a reason
   */
  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    return steps.map((step) => {
      if (isJavaScriptFamily(step.file ?? "")) return skip(step, JAVASCRIPT_MANUAL);
      const chain = proposeChain(step, context.projectRoot, context.consoleMethod);
      if (chain !== undefined) return chain;
      const sc = buildContext(step, context.projectRoot, context.consoleMethod);
      if (isResult(sc)) return sc;
      if (sc.fn?.isAsync === true) return proposeAwait(sc);
      const manual = reactCallbackReason(sc);
      if (manual !== undefined) return skip(step, manual);
      if (!sc.typed && sc.fn === undefined) return skip(step, "the call is at module top level of a plain JavaScript file, where `await` is not available in CommonJS and no .catch() fix is offered for a call; add the handler by hand");
      return proposeSynchronous(sc, context.choices);
    });
  }
}
