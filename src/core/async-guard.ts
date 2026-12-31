/**
 * AsyncAudit: أداة فحص ذكية لمراقبة العمليات غير المتزامنة (Asynchronous Operations).
 * تعتمد على الـ file-scanner المشترك لضمان معمارية نظيفة وخالية من التكرار.
 */
import { memoPerSource } from "../utils/source-index.js";
import { AsyncExportIndex } from "../utils/async-export-index.js";
import { bareCallAt, endsStatement, findClosingParen } from "../utils/bare-call.js";
import { collectBindings } from "../utils/declared-bindings.js";
import type { FileBindings } from "../utils/declared-bindings.js";
import type { BareCall } from "../utils/bare-call.js";
import { scanProjectFiles } from "../utils/file-scanner.js";
import { enclosingFunction, insideJsxAttribute, insideTypeDeclaration, isDeclarationSignature, isStatementPosition } from "../utils/enclosing-function.js";
import type { EnclosingFunction } from "../utils/enclosing-function.js";
import { mayContainJsx } from "../utils/jsx-text.js";
import { chainIsConsumed, continuesThenChain, isMicrotaskDeferral, isTestRunnerCommandChain, receiverCannotReject } from "../utils/promise-chain-context.js";
import { topLevelAwaitAllowed } from "../utils/module-kind.js";
import { extensionOf, extensionsToScan, ruleAppliesTo } from "../utils/rule-extensions.js";
import { BaseGuard } from "./base-guard.js";
import type { AuditResult, AuditContext, GuardFinding } from "./types.js";

export interface AsyncAuditResult { // muraqib-ignore-dead: auto-suppressed by script for AsyncAuditResult
  isClean: boolean;
  reports: string[];
  unhandledPromises: string[];
  missingAwait: string[];
  callbackHell: string[];
  floatingPromises: string[];
  /** Structured findings, one per entry in `reports` (same order), with file and line. */
  findings: AsyncFinding[];
}

interface AsyncAuditOptions {
  targetPath: string;
}

/** `callback` or `cb` passed as an argument (`(callback, ...`, `, cb)`) or called with arguments (`callback(null, result)`); not `callback.mock` and not a bare `cb()`. */
const CALLBACK_ARGUMENT = /[(,]\s*(?:callback|cb)\s*(?=[,)])|\b(?:callback|cb)\s*\(\s*[^)\s]/;

/**
 * An arrow whose whole body is the call of the callback (`(...args) => callback(type, ...args)`, `html => callback(null, html)`):
 * it forwards its arguments (an event listener, a promise bridged to a node-style callback), so nothing is nested.
 * Accepts "(...args) => callback(type, ...args)" and "x =>cb(x)"; rejects "(err) => { callback(err) }" and "=> callbacks(x)".
 * Tester: https://regex101.com/?regex=%3D%3E%5Cs*(%3F%3Acallback%7Ccb)%5Cs*%5C(&flags=g
 */
const FORWARDING_ARROW_CALL = /=>\s*(?:callback|cb)\s*\(/g;

/**
 * The same `callback` handed on as the last argument of a promise chain (`.then(html => callback(null, html), callback)`).
 * Accepts ", callback);" and ",cb)"; rejects "(callback, a)".
 * Tester: https://regex101.com/?regex=%2C%5Cs*(%3F%3Acallback%7Ccb)%5Cs*%5C)%5Cs*%3B%3F%24
 */
const PROMISE_BRIDGE_TAIL = /,\s*(?:callback|cb)\s*\)\s*;?$/;

/**
 * The line without its forwarding calls: `x => callback(a)` becomes `x => (a)`, so a `callback` that only forwards is not
 * counted as a callback argument. A `callback` that appears anywhere else on the line (`run(callback, ...)`, a block body
 * that calls `callback(err)`) is kept and still counts.
 */
function withoutForwardingCalls(line: string): string {
  const stripped = line.replace(FORWARDING_ARROW_CALL, "=> (");
  return stripped !== line && /\.then\s*\(/.test(line) ? stripped.replace(PROMISE_BRIDGE_TAIL, ")") : stripped;
}

/** The inline arrow's own parameter is the callback (`(cb) => setTimeout(cb, 0)`, `callback => run(callback)`): it is handed on, not nested. */
const OWN_CALLBACK_PARAMETER = /(?:\([^()]*\b(?:callback|cb)\b[^()]*\)|\b(?:callback|cb))\s*=>/;

/**
 * A line that is the body of an arrow started on the previous line (`(_req, _file, callback) =>` then `callback(null, x));`):
 * the arrow forwards to the callback, as `=> callback(...)` on one line does.
 * Accepts "callback(null, name));" and "cb(a)"; rejects "callbacks(a)" and "run(callback)".
 */
const CALLBACK_CALL_START = /^(?:callback|cb)\s*\(/;
/** The previous line ends with an arrow: accepts "((_req, callback) =>"; rejects "a(b)". */
const ARROW_END = /=>$/;

/**
 * An arrow with no parameters and an expression body (`() => next()`) only defers an expression: it receives no
 * result, so it is not a step of a callback chain. Accepts "() => a(b)"; rejects "() => {" and "(x) => a(x)".
 */
const THUNK_ARROW = /\(\s*\)\s*=>(?!\s*\{)/g;

/** A function written on the line that can continue a callback chain (a thunk cannot). */
const INLINE_CONTINUATION = /=>|\bfunction\b/;

/** `callback(` or `cb(`: the callback is run here, not merely passed on. */
const CALLBACK_IS_CALLED = /\b(?:callback|cb)\s*\(/;

/**
 * Parentheses alone are not nesting. A line with no continuation function is not a pyramid when it only defers an
 * expression (`defer(() => transform(callback(data)))`) or only passes the callback on (`proxy(callback, empty())`).
 */
function onlyHandsOnOrDefers(line: string): boolean {
  const withoutThunks = line.replace(THUNK_ARROW, "");
  return !INLINE_CONTINUATION.test(withoutThunks) && (withoutThunks !== line || !CALLBACK_IS_CALLED.test(line));
}

/** A line that starts a JSX attribute value: `onChange={...}`, `render={...}`. */
const JSX_PROP_START = /(?:^|\s)[A-Za-z_][\w:-]*=\{/;

/** `new Promise((resolve) => ...)`: an executor without a `reject` parameter can only fulfil. */
const FULFIL_ONLY_EXECUTOR = /new\s+Promise\s*\(\s*(?:async\s+)?(?:\(\s*\w+\s*\)|\w+)\s*=>|new\s+Promise\s*\(\s*(?:async\s+)?function\s*\w*\s*\(\s*\w+\s*\)/;

/**
 * The type arguments after a name (`Promise<Record<string, User>>`), innermost first: a comma in them separates no
 * arguments. A comparison is not one: a space comes before its `<`, or the next `>` is that of an arrow (`n<max,e=>log(e)`).
 */
const TYPE_ARGUMENTS = /(?<=[\w$])<[^<>()]*(?<!=)>/g;

/** How many levels of nested type arguments are removed. */
const MAX_TYPE_DEPTH = 5;

/** True when `args` holds a second argument, e.g. `onFulfilled, onRejected`. A trailing comma adds none. */
function hasSecondArgument(args: string): boolean {
  let text = args.trimEnd().replace(/,$/, "");
  for (let level = 0; level < MAX_TYPE_DEPTH; level++) {
    const shorter = text.replace(TYPE_ARGUMENTS, "");
    if (shorter === text) break;
    text = shorter;
  }
  let depth = 0;
  for (const ch of text) {
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "," && depth === 0) return true;
  }
  return false;
}

/** The promise method called right after a closing parenthesis: `.then(`, `?.catch(`, `.then<User>(`. */
const PROMISE_LINK = /^\s*\??\.\s*(then|catch|finally)\s*(?:<[^<>()]*(?:<[^<>()]*>[^<>()]*)*>\s*)?(?=\()/;

/**
 * Whether the promise chain that starts at `start` handles rejection: a `.then(` in it passes an `onRejected` argument,
 * or it goes on into a `.catch(`, however many lines the calls and their arguments span. Only links of this chain count,
 * not a `.catch(` inside an argument or in another statement.
 *
 * @param source - Masked source
 * @param start - Index of the call that creates the promise (`fetch(`), or of a `.then(`
 */
function chainHandlesRejection(source: string, start: number): boolean {
  let method = source.startsWith(".then", start) ? "then" : undefined;
  let position = start;
  for (;;) {
    const open = source.indexOf("(", position);
    const close = open === -1 ? -1 : findClosingParen(source, open);
    if (close === -1) return false;
    if (method === "then" && hasSecondArgument(source.slice(open + 1, close))) return true;
    const next = PROMISE_LINK.exec(source.slice(close + 1));
    if (next === null) return false;
    method = next[1];
    if (method === "catch") return true;
    position = close + 1 + next[0].length;
  }
}

/** Whether the call that starts at `start` closes on another line than the one it starts on. */
function spansLines(source: string, start: number): boolean {
  const open = source.indexOf("(", start);
  const close = open === -1 ? -1 : findClosingParen(source, open);
  return close !== -1 && source.slice(start, close).includes("\n");
}

/** Files that implement the audit itself: they quote the patterns they look for. */
const SELF_SKIP = /(?:^|\/)core\/(?:async|security)-guard(?:\.|$)/;

/** A structured async finding. `code` is stable and never derived from the file path or message. */
export type AsyncFinding = GuardFinding; // muraqib-ignore-dead: structured finding shape of AsyncAuditResult

/** Previous line ends mid-expression, so the next line is not a statement of its own. */
const CONTINUATION_END = /(?:[=(,?:|&+\-<>![]|\b(?:return|await|void|yield|else|typeof))$/;

/** Statement that is a bare call to something that always returns a promise: `fetch(`, `window.fetch(`, `axios(`, `axios.get(`. */
const FLOATING_START = /^(?:(?:window|globalThis|self)\.)?fetch\s*\(|^axios(?:\.[A-Za-z_$][\w$]*)?\s*\(/;

/**
 * A statement calling `request` or `query`. The names alone say nothing (`request` of `node:http` and of the `request`
 * package take a callback, a router's `query` is synchronous), so {@link returnsPromise} must find evidence.
 */
const EVIDENCE_NEEDED_START = /^(request|query)\s*\(/;

/** The name of a bare call at the start of a statement. Accepts "request(a)" and "fetch (x)"; rejects "window.fetch(x)" and "axios.get(x)". */
const BARE_CALLEE = /^([A-Za-z_$][\w$]*)\s*\(/;

/** Method/function declaration header such as `query(sql: string): Row[] {`. */
const DECLARATION_END = /\)\s*(?::\s*[^=;{]+)?\s*\{\s*$/;

/** Names of functions and of methods/properties declared in (masked) `source`. */
interface DeclaredNames {
  functions: Set<string>;
  methods: Set<string>;
}

/** What a file declares: which names are async and which are plainly synchronous (a name in both is ambiguous). */
interface DeclaredCallables {
  async: DeclaredNames;
  sync: DeclaredNames;
}

/** Words that start a block (`if (x) {`) and are never a method name. */
const NOT_A_METHOD = new Set(["if", "for", "while", "switch", "catch", "function", "return", "with", "else", "do", "try", "constructor"]);

function addAll(target: Set<string>, matches: Iterable<RegExpMatchArray>, group = 1): void {
  for (const match of matches) {
    const name = match[group];
    if (name !== undefined) target.add(name);
  }
}

/**
 * Names of async functions and methods/properties, and of synchronous ones, declared in (masked) `source`. A type
 * annotation is read for 1,000 characters at most: without a limit, every `const a:` with no `=` after it reads the rest
 * of the file.
 */
function collectCallables(source: string): DeclaredCallables {
  const asyncNames: DeclaredNames = { functions: new Set(), methods: new Set() };
  const syncNames: DeclaredNames = { functions: new Set(), methods: new Set() };
  addAll(asyncNames.functions, source.matchAll(/\basync\s+function\s*\*?\s*([A-Za-z_$][\w$]*)/g));
  addAll(asyncNames.functions, source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]{1,1000})?=\s*async\b/g));
  addAll(asyncNames.methods, source.matchAll(/^[ \t]*(?:(?:public|private|protected|static|override|readonly)\s+)*async\s+([A-Za-z_$][\w$]*)\s*[(<]/gm));
  asyncNames.methods.delete("function");
  addAll(asyncNames.methods, source.matchAll(/^[ \t]*(?:(?:public|private|protected|static|override|readonly)\s+)*([A-Za-z_$][\w$]*)\s*(?::[^=]{1,1000})?=\s*async\b/gm));
  addAll(syncNames.functions, source.matchAll(/(?<!\basync\s+)\bfunction\s+([A-Za-z_$][\w$]*)/g));
  // No two adjacent parts match the same space: a word before thousands of blank lines was read again for each of them.
  const method = /^[ \t]*(?:(?:public|private|protected|static|override|readonly|get|set)[ \t]+)*([A-Za-z_$][\w$]*)\s*(?:<[^>\n]*>\s*)?\([^)\n]*\)\s*(?::[^={;\n]+)?\{/gm;
  for (const match of source.matchAll(method)) {
    const name = match[1];
    if (name !== undefined && !NOT_A_METHOD.has(name)) syncNames.methods.add(name);
  }
  addAll(syncNames.methods, source.matchAll(/^[ \t]*(?:(?:public|private|protected|static|override|readonly)[ \t]+)*([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*(?!async\b)(?:\(|[A-Za-z_$][\w$]*\s*=>)/gm));
  return { async: asyncNames, sync: syncNames };
}

/** How many `async function name` and `const name = async` declarations the file has; one search per name and file. */
const asyncDeclarationCount = memoPerSource((source, name: string) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    (source.match(new RegExp(`\\basync\\s+function\\s*\\*?\\s*${escaped}(?![\\w$])`, "g"))?.length ?? 0) +
    (source.match(new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*(?::[^=]{1,1000})?=\\s*async\\b`, "g"))?.length ?? 0)
  );
});

/**
 * True when the only things that bind `name` in the file are its own async declarations: any other binding
 * (a parameter, a `const`, a destructured name, a class member, a sync function of the same name) makes a call
 * to `name` ambiguous.
 */
function soleAsyncBinding(source: string, bindings: FileBindings, name: string): boolean {
  return (bindings.declared.get(name) ?? 0) === asyncDeclarationCount(source, name) && !bindings.imported.has(name);
}

/** What may follow a call for its result not to be the value that is awaited or chained: `request(app).get(...)`. */
const MEMBER_ACCESS = /^\s*(?:\??\.|\[|\()/;
const PROMISE_METHOD = /^\s*\.\s*(?:then|catch|finally)\s*\(/;

/** Whether the file itself treats the result of `name(...)` as a promise: `await name(x)` or `name(x).then(...)`. */
function searchPromiseUse(source: string, name: "request" | "query"): boolean {
  for (const match of source.matchAll(new RegExp(`(?<![\\w$.])(await\\s+)?${name}\\s*\\(`, "g"))) {
    const close = findClosingParen(source, match.index + match[0].length - 1);
    if (close === -1) continue;
    const rest = source.slice(close + 1, close + 200);
    if (PROMISE_METHOD.test(rest) || (match[1] !== undefined && !MEMBER_ACCESS.test(rest))) return true;
  }
  return false;
}

/** {@link searchPromiseUse}, once per file: it reads the whole file and every `request(` / `query(` line asks. */
const usedAsPromise = memoPerSource(searchPromiseUse);

/**
 * Evidence that the `request(...)` / `query(...)` of this file returns a promise: the only binding of the name is an
 * `async` declaration of this file, or an import of an `async` function of another project file; or the name is not
 * declared here (imported or global) and the file itself awaits or chains its result.
 */
function returnsPromise(name: "request" | "query", ctx: Pick<LineContext, "content" | "bindings" | "callables" | "imported">): boolean {
  const { content, bindings, callables, imported } = ctx;
  if (callables.async.functions.has(name)) return soleAsyncBinding(content, bindings(), name);
  if (bindings().declared.has(name) || (bindings().imported.get(name) ?? 0) > 1) return false;
  return imported.has(name) || usedAsPromise(content, name);
}

/** Everything a rule may inspect about the line under examination. */
interface LineContext {
  relativePath: string;
  lineNum: number;
  /** Offset of the line's first character within the masked file content. */
  offset: number;
  /** The raw (masked) line and its trimmed form. */
  line: string;
  trimmed: string;
  /** The previous non-empty line ends mid-expression, so this line is not a statement of its own. */
  isContinuation: boolean;
  /** The previous non-empty line, trimmed (empty at the start of the file). */
  previousLine: string;
  /** This line and the next four, joined (the window in which a `.catch(` is looked for). */
  nextWindow: string;
  /** Lines after this one. */
  following: () => string;
  content: string;
  callables: DeclaredCallables;
  /** Every binding of every name in the file (computed on first use). */
  bindings: () => FileBindings;
  /** Local names bound by a relative import to an async function exported by another project file. */
  imported: ReadonlySet<string>;
  /** The call that is this whole statement (`save(1);`, `Promise.all([...]);`), if the line starts one. */
  bareCall: () => BareCall | undefined;
  /** The function the line is in: `async`, `sync` (a plain function, arrow or method) or `none` (module level). Computed on first use. */
  enclosing: () => EnclosingFunction;
  /** Whether the line is inside a JSX attribute value (`onClick={() => { ... }}`). Computed on first use. */
  inJsxAttribute: () => boolean;
  /** Whether `await` is legal at module top level in this file (computed on first use): not in a CommonJS `.js` or `.cjs` file. */
  topLevelAwait: () => boolean;
}

/** Whether the file is plain TypeScript, where the rules keep their original behaviour. */
const isPlainTs = (file: string): boolean => extensionOf(file) === "ts";

/** Offset of the code a finding of `code` is about: its `.then(`, its `new Promise`, else the first character of the statement. */
function findingOffset(code: string, ctx: Pick<LineContext, "offset" | "line">): number {
  let column = ctx.line.search(/\S/);
  if (code === "ASYNC_THEN_WITHOUT_CATCH") column = ctx.line.indexOf(".then(");
  else if (code === "ASYNC_UNHANDLED_PROMISE") column = ctx.line.search(/new\s+Promise/);
  return ctx.offset + Math.max(0, column);
}

/** The end of every specific advice: why `await` cannot simply be added where the finding is. */
const NOT_ASYNC = "that is not async (an effect or event handler, for example), where `await` is a syntax error.";

/**
 * Advice for a finding that sits in a plain (non-async) function or callback, such as a `useEffect` body or an event
 * handler, in any file type the rules read (`.ts`, `.tsx`, `.jsx`, ...). There `await` is a syntax error and making the
 * callback async is wrong (React would receive a Promise as the cleanup function), so no rule may answer with the
 * general "use async/await": each says what to write instead (`.catch()`, `void`, a named function).
 *
 * @returns The advice, or `undefined` when the general advice is right (async function or module level)
 */
function callbackAdvice(code: string, ctx: LineContext): string | undefined {
  if (enclosingFunction(ctx.content, findingOffset(code, ctx)) !== "sync") return undefined;
  if (code === "ASYNC_THEN_WITHOUT_CATCH") {
    return `This chain is inside a function or callback ${NOT_ASYNC} Add \`.catch(handleError)\` at the end of the chain. Do not make the callback async.`;
  }
  if (code === "ASYNC_UNHANDLED_PROMISE") {
    return `This promise is created inside a function or callback ${NOT_ASYNC} Add \`.catch(handleError)\` to it. Do not make the callback async.`;
  }
  if (code === "ASYNC_CALLBACK_HELL") {
    return `These callbacks are inside a function or callback ${NOT_ASYNC} Move the nested steps into a named \`async\` function that uses async/await, call it as \`void name()\`, and do not make the callback async.`;
  }
  const callee = ctx.bareCall()?.callee ?? /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/.exec(ctx.trimmed)?.[1] ?? "call";
  return `This call is inside a callback ${NOT_ASYNC} Write \`void ${callee}()\` to start it on purpose (a rejection then stays unhandled), or \`${callee}().catch(handleError)\` to handle it. Do not make the callback async.`;
}

/** The next link of a method chain right after a call: `.then(`, `?.json(`, `.get<User>(`. */
const CHAIN_LINK = /^\s*\??(\.)\s*[A-Za-z_$][\w$]*\s*(?:<[^<>()]*>)?\s*\(/;

/** Whether the `.then(` at `thenIndex` is a link of the chain that begins with the call at `start`. */
function chainContainsThen(masked: string, start: number, thenIndex: number): boolean {
  let open = masked.indexOf("(", start);
  while (open !== -1 && open < thenIndex) {
    const close = findClosingParen(masked, open);
    if (close === -1) return false;
    const link = CHAIN_LINK.exec(masked.slice(close + 1, thenIndex + ".then(".length));
    if (link === null) return false;
    if (close + 1 + link[0].indexOf(".") === thenIndex) return true;
    open = close + link[0].length;
  }
  return false;
}

/** A rule that fired, before findings about the same statement are merged. */
interface Candidate {
  rule: AsyncRule;
  ctx: LineContext;
  message: string;
  severity: AsyncFinding["severity"];
}

/**
 * One problem, one finding: a dropped `fetch(...).then(...)` is both a floating promise and a chain without
 * `.catch()`. The chain finding is kept (it names what to fix), with the severity of the dropped call so that a `.ts`
 * file still fails as before. A dropped call that is another statement, even on the same line, is kept. Findings with
 * the same message are one.
 */
function mergeCandidates(content: string, candidates: readonly Candidate[]): Candidate[] {
  const chains = candidates.filter((c) => c.rule.code === "ASYNC_THEN_WITHOUT_CATCH");
  const kept = candidates.filter((candidate) => {
    if (candidate.rule.code !== "ASYNC_FLOATING_PROMISE") return true;
    const start = findingOffset(candidate.rule.code, candidate.ctx);
    const chain = chains.find((c) => chainContainsThen(content, start, findingOffset(c.rule.code, c.ctx)));
    if (chain === undefined) return true;
    if (candidate.severity === "error") chain.severity = "error";
    return false;
  });
  const seen = new Set<string>();
  return kept.filter((c) => !seen.has(c.message) && seen.add(c.message));
}

/**
 * Whether `await` can be written where the statement is. In `.ts` files that is not asked (the rule is unchanged); in
 * the other extensions a local or imported async function called bare inside a plain callback (a `useEffect` body, a JSX
 * handler) is a deliberate non-finding: fire-and-forget is common there and the maintainers chose not to warn. Calls
 * that are certain promises (`fetch`, `axios`, `new Promise`, `.then()` chains) are not gated by this and are reported
 * everywhere, with the `void` / `.catch()` advice of {@link callbackAdvice} when the callback is not async.
 */
function awaitIsPossible(ctx: Pick<LineContext, "relativePath" | "enclosing" | "topLevelAwait">): boolean {
  if (isPlainTs(ctx.relativePath)) return true;
  const where = ctx.enclosing();
  // Top-level `await` is a syntax error in CommonJS, so a call there cannot be fixed by awaiting it.
  return where === "none" ? ctx.topLevelAwait() : where !== "sync";
}

type FindingBucket = "unhandledPromises" | "missingAwait" | "callbackHell" | "floatingPromises";

/** A single line-level check: `check` returns the finding message when the line violates the rule. */
interface AsyncRule {
  code: string;
  severity: AsyncFinding["severity"];
  /** Result list that also receives `file:line` for this rule (kept for the legacy result shape). */
  bucket?: FindingBucket;
  /** File extensions the rule is enabled on (without the dot). Omitted: `.ts` only, until a trial shows otherwise. */
  extensions?: readonly string[];
  check: (ctx: LineContext) => string | undefined;
}

/**
 * A rule that is an error in `.ts` is a warning in the other extensions: there it was checked on far fewer
 * findings, so it does not fail a build until a larger trial says it can.
 */
function severityFor(rule: AsyncRule, file: string): AsyncFinding["severity"] {
  return rule.severity === "error" && !isPlainTs(file) ? "warning" : rule.severity;
}

/**
 * Extensions the TypeScript-family rules are enabled on: `.ts` plus `.tsx`, `.mts`, `.cts` and `.jsx`.
 */
const ASYNC_TS_EXTENSIONS: readonly string[] = ["ts", "tsx", "mts", "cts", "jsx"];

/**
 * Extensions of every async rule except `ASYNC_CALLBACK_HELL`: {@link ASYNC_TS_EXTENSIONS} plus plain JavaScript (`.js`,
 * `.mjs`, `.cjs`), where an `error` rule is reported as a warning (see `severityFor`). Plain JavaScript was switched on
 * after a run on axios, express, fastify, mocha, request, chalk and the Cypress kitchen-sink app: four findings, one of
 * them wrong (`ASYNC_CALLBACK_HELL` on a ternary in axios), so that rule stays off for JavaScript; the other three
 * (`.then()` without `.catch()` in jQuery and mocha code) are real. Cypress commands, an intentional `void`, an object
 * property value and promises that cannot reject (the doubtful cases of an earlier review) are pinned by tests.
 */
const ASYNC_EXTENSIONS: readonly string[] = [...ASYNC_TS_EXTENSIONS, "js", "mjs", "cjs"];

const ASYNC_RULES: readonly AsyncRule[] = [
  {
    code: "ASYNC_UNHANDLED_PROMISE",
    extensions: ASYNC_EXTENSIONS,
    severity: "error",
    bucket: "unhandledPromises",
    // `new Promise((resolve, reject) => ...)` whose rejection nobody can see: a bare statement. A promise that is
    // awaited, returned, assigned or passed on is somebody else's to handle, so it is not reported.
    check: ({ line, trimmed, nextWindow, content, offset, relativePath, lineNum }) => {
      const created = /new\s+Promise\s*\(/.exec(line);
      if (created === null || FULFIL_ONLY_EXECUTOR.test(trimmed) || nextWindow.includes(".catch(")) return undefined;
      if (chainIsConsumed(content, offset + created.index)) return undefined;
      return `Unhandled Promise at ${relativePath}:${lineNum} — add .catch() or try/catch`;
    },
  },
  {
    // A statement that is only `name(...)` / `this.name(...)` for an async function or method declared in this
    // file, with any arguments and over any number of lines. A name that the file also declares as a plain
    // synchronous function or method is ambiguous and is left alone; so is `obj.name(...)` (what `obj` is is unknown).
    code: "ASYNC_MISSING_AWAIT",
    extensions: ASYNC_EXTENSIONS,
    severity: "warning",
    bucket: "missingAwait",
    check: (ctx) => {
      const { bareCall, callables, bindings, content, relativePath, lineNum } = ctx;
      const call = bareCall();
      if (call === undefined || call.callee.startsWith("Promise.") || !awaitIsPossible(ctx)) return undefined;
      const isMethod = call.callee.startsWith("this.");
      const name = isMethod ? call.callee.slice("this.".length) : call.callee;
      const declaredAsync = (isMethod ? callables.async.methods : callables.async.functions).has(name);
      const declaredSync = (isMethod ? callables.sync.methods : callables.sync.functions).has(name);
      if (declaredAsync && !isMethod && !soleAsyncBinding(content, bindings(), name)) return undefined;
      return declaredAsync && !declaredSync ? `Missing await for async call: ${relativePath}:${lineNum} — ${name}() returns a Promise` : undefined;
    },
  },
  {
    // `load(1);` where `load` was imported with a relative import of an `export async function` (or an exported
    // async arrow const) of another project file. A name that this file also declares itself is not an import.
    code: "ASYNC_MISSING_AWAIT",
    extensions: ASYNC_EXTENSIONS,
    severity: "warning",
    bucket: "missingAwait",
    check: (ctx) => {
      const { bareCall, callables, bindings, imported, relativePath, lineNum } = ctx;
      const name = bareCall()?.callee;
      if (name === undefined || !imported.has(name) || !awaitIsPossible(ctx) || callables.async.functions.has(name) || callables.sync.functions.has(name)) return undefined;
      // The import is the only binding of the name: a parameter, a local `const`, a class member or a nested
      // function of the same name means the call may be to something else.
      if (bindings().declared.has(name) || (bindings().imported.get(name) ?? 0) !== 1) return undefined;
      return `Missing await for async call: ${relativePath}:${lineNum} — ${name}() returns a Promise (imported)`;
    },
  },
  {
    // `Promise.all([...]);` (also allSettled, race, any) as a statement: the combined promise is dropped.
    code: "ASYNC_MISSING_AWAIT",
    extensions: ASYNC_EXTENSIONS,
    severity: "warning",
    bucket: "missingAwait",
    check: (ctx) => {
      const { bareCall, relativePath, lineNum } = ctx;
      const call = bareCall();
      return call !== undefined && call.callee.startsWith("Promise.") && awaitIsPossible(ctx)
        ? `Missing await for ${call.callee}(): ${relativePath}:${lineNum} — the combined Promise is not awaited, returned or handled`
        : undefined;
    },
  },
  {
    code: "ASYNC_CALLBACK_HELL",
    // A line-shape heuristic: on plain JavaScript (callbacks are idiomatic there) it flagged a ternary in axios.
    extensions: ASYNC_TS_EXTENSIONS,
    severity: "warning",
    bucket: "callbackHell",
    // Three or more closing parentheses and a `callback` / `cb` handed on (`run(callback, ...)`) or called with
    // arguments (`callback(null, result)`). `callback.mock`, `callbacks` and a bare `cb()` are not a nested callback.
    // A `cb` that is the inline arrow's own parameter (`(cb) => setTimeout(cb, 0)`) is handed on, not nested, and
    // a handler passed as a JSX prop (`onChange={...}`) is React plumbing, not a callback pyramid. An arrow that only
    // forwards to the callback (`client.on(event, (...args) => callback(type, ...args))`) is no nesting either,
    // nor is a line that only passes the callback on or defers its call (see `onlyHandsOnOrDefers`).
    check: ({ trimmed, previousLine, relativePath, lineNum, inJsxAttribute }) => {
      if (CALLBACK_CALL_START.test(trimmed) && ARROW_END.test(previousLine)) return undefined;
      const callbackDepth = (trimmed.match(/\)/g) ?? []).length;
      if (callbackDepth < 3 || !CALLBACK_ARGUMENT.test(withoutForwardingCalls(trimmed)) || OWN_CALLBACK_PARAMETER.test(trimmed)) return undefined;
      if (onlyHandsOnOrDefers(trimmed)) return undefined;
      if (mayContainJsx(relativePath) && (JSX_PROP_START.test(trimmed) || inJsxAttribute())) return undefined;
      return `Potential callback hell: ${relativePath}:${lineNum} — consider async/await`;
    },
  },
  {
    // The statement itself starts with the call (so never `const x = fetch(`, `return`, `await`, `void`,
    // `.then(` ...), is not a method declaration and its chain does not handle a rejection.
    code: "ASYNC_FLOATING_PROMISE",
    extensions: ASYNC_EXTENSIONS,
    severity: "error",
    bucket: "floatingPromises",
    check: (ctx) => {
      const { trimmed, isContinuation, following, relativePath, lineNum, content, offset, line, bindings } = ctx;
      const needsEvidence = EVIDENCE_NEEDED_START.exec(trimmed)?.[1] as "request" | "query" | undefined;
      if ((needsEvidence === undefined && !FLOATING_START.test(trimmed)) || isContinuation || DECLARATION_END.test(trimmed)) {
        return undefined;
      }
      const statementStart = offset + (line.length - line.trimStart().length);
      if (chainHandlesRejection(content, statementStart)) return undefined;
      // The next line says how the chain goes on only when the call ends on its own line. That chain is left to
      // ASYNC_THEN_WITHOUT_CATCH; the lines of a longer call are its arguments.
      if (!spansLines(content, statementStart) && (trimmed.includes(".catch(") || /^\.(?:then|catch|finally)\b/.test(following()))) return undefined;
      if (needsEvidence !== undefined) {
        if (!returnsPromise(needsEvidence, ctx)) return undefined;
      } else {
        // `fetch(...)` where the file declares its own `fetch` (a function, a constant, a parameter) is that function, not
        // the global one; it is judged as a call to a declared function (ASYNC_MISSING_AWAIT), not by its name.
        const called = BARE_CALLEE.exec(trimmed)?.[1];
        if (called !== undefined && bindings().declared.has(called) && !soleAsyncBinding(content, bindings(), called)) return undefined;
      }
      // `fetch(request: {...}): Promise<X>;` in an interface, a `declare` block or an object type declares a member.
      if (insideTypeDeclaration(content, statementStart) || isDeclarationSignature(content, statementStart)) return undefined;
      return `Floating Promise: ${relativePath}:${lineNum} — Promise result is ignored`;
    },
  },
  {
    // A chain that is returned, awaited, assigned or passed as an argument is handled by whoever receives it.
    code: "ASYNC_THEN_WITHOUT_CATCH",
    extensions: ASYNC_EXTENSIONS,
    severity: "warning",
    check: ({ trimmed, nextWindow, content, offset, line, relativePath, lineNum }) => {
      if (!trimmed.includes(".then(") || nextWindow.includes(".catch(")) return undefined;
      const thenIndex = offset + line.indexOf(".then(");
      if (continuesThenChain(content, thenIndex) || isMicrotaskDeferral(content, thenIndex) || isTestRunnerCommandChain(content, thenIndex) || receiverCannotReject(content, thenIndex)) return undefined;
      return chainHandlesRejection(content, thenIndex) || chainIsConsumed(content, thenIndex)
        ? undefined
        : `Promise chain without .catch(): ${relativePath}:${lineNum}`;
    },
  },
];

/** Each async rule code with the extensions it is enabled on, so a report can say which rules a file type is not checked by. */
export const ASYNC_RULE_EXTENSIONS_BY_CODE: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  ASYNC_RULES.map((rule) => [rule.code, rule.extensions ?? ["ts"]] as const),
);

/** Every extension at least one async rule is enabled on: the files `async-guard` reads. */
export const ASYNC_RULE_EXTENSIONS: readonly string[] = extensionsToScan(ASYNC_RULES.map((rule) => rule.extensions));

/** Rules about a dropped call. They look at every statement of a line; the other rules read the line as a whole. */
const STATEMENT_RULES: readonly AsyncRule[] = ASYNC_RULES.filter((rule) => rule.code === "ASYNC_MISSING_AWAIT" || rule.code === "ASYNC_FLOATING_PROMISE");

/** A statement that does not start its line: the text after a `{`, `;` or `}` of the same line. */
interface InlineStatement {
  offset: number;
  text: string;
}

/**
 * The calls that are whole statements but share their line with other code before them
 * (`function f(): void { save(); fetch(url); }`).
 */
function inlineCallStatements(content: string, line: string, lineOffset: number): InlineStatement[] {
  const statements: InlineStatement[] = [];
  for (const boundary of line.matchAll(/[{};][ \t]*(?=[A-Za-z_$])/g)) {
    const column = boundary.index + boundary[0].length;
    const offset = lineOffset + column;
    const head = /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*(?:<[^<>()]*>)?\s*\(/.exec(line.slice(column));
    if (head === null) continue;
    const close = findClosingParen(content, offset + head[0].length - 1);
    if (close === -1 || !endsStatement(content, close) || !isStatementPosition(content, offset)) continue;
    statements.push({ offset, text: content.slice(offset, close + 1) });
  }
  return statements;
}

/** The first non-blank line at or after `from`, trimmed (empty when there is none). */
function nextStatementLine(lines: readonly string[], from: number): string {
  for (let i = from; i < lines.length; i++) {
    const trimmed = lines[i]?.trim() ?? "";
    if (trimmed.length > 0) return trimmed;
  }
  return "";
}

function performAsyncAuditInternal(targetPath: string): AsyncAuditResult {
  const findings: AsyncFinding[] = [];
  const buckets: Record<FindingBucket, string[]> = {
    unhandledPromises: [],
    missingAwait: [],
    callbackHell: [],
    floatingPromises: [],
  };

  // Read only the extensions some rule is enabled on (`.ts` unless a rule lists more). Build output folders,
  // `.min.js` and generated files are left out by the file scanner.
  const scannedFiles = scanProjectFiles(targetPath, [...ASYNC_RULE_EXTENSIONS]);
  const index = new AsyncExportIndex(scannedFiles);
  const moduleTypeCache = new Map<string, boolean>();
  for (const scannedFile of scannedFiles) {
    const { relativePath } = scannedFile;
    // Skip scanning the guard and related guards themselves to avoid self-matching callback patterns
    if (SELF_SKIP.test(relativePath.replace(/\\/g, "/"))) continue;
    // Strings, template text and comments are data, not executed code (e.g. a browser script
    // embedded in a template literal); mask them so only real statements are inspected.
    const content = index.maskedSource(relativePath);
    const lines = content.split("\n");
    const callables = collectCallables(content);
    const imported = index.importedAsyncNames(relativePath);
    let bindingsCache: FileBindings | undefined;
    let topLevelAwaitCache: boolean | undefined;
    let lineStart = 0;
    let previous = "";
    const candidates: Candidate[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const offset = lineStart;
      lineStart += (line?.length ?? 0) + 1;
      if (line === undefined) continue;
      const trimmed = line.trim();
      const isContinuation = CONTINUATION_END.test(previous);
      const previousLine = previous;
      if (trimmed.length > 0) previous = trimmed;
      if (trimmed.length === 0) continue;

      const contextAt = (at: number, text: string, statement: string, continued: boolean): LineContext => {
        let bare: { value: BareCall | undefined } | undefined;
        let enclosingCache: EnclosingFunction | undefined;
        let jsxAttributeCache: boolean | undefined;
        return {
          relativePath,
          lineNum: i + 1,
          offset: at,
          line: text,
          trimmed: statement,
          isContinuation: continued,
          previousLine,
          get nextWindow(): string {
            return lines.slice(i, i + 5).join(" ");
          },
          following: () => nextStatementLine(lines, i + 1),
          content,
          callables,
          bindings: () => (bindingsCache ??= collectBindings(content)),
          imported,
          bareCall: () => {
            if (continued) return undefined;
            bare ??= { value: bareCallAt(content, at) };
            return bare.value;
          },
          enclosing: () => (enclosingCache ??= enclosingFunction(content, at)),
          inJsxAttribute: () => (jsxAttributeCache ??= insideJsxAttribute(content, at)),
          topLevelAwait: () => (topLevelAwaitCache ??= topLevelAwaitAllowed(scannedFile.path, targetPath, moduleTypeCache)),
        };
      };

      const apply = (rules: readonly AsyncRule[], ctx: LineContext): void => {
        for (const rule of rules) {
          if (!ruleAppliesTo(rule.extensions, relativePath)) continue;
          const message = rule.check(ctx);
          if (message !== undefined) candidates.push({ rule, ctx, message, severity: severityFor(rule, relativePath) });
        }
      };

      apply(ASYNC_RULES, contextAt(offset, line, trimmed, isContinuation));
      for (const statement of inlineCallStatements(content, line, offset)) {
        apply(STATEMENT_RULES, contextAt(statement.offset, statement.text, statement.text, false));
      }
    }

    for (const { rule, ctx, message, severity } of mergeCandidates(content, candidates)) {
      if (rule.bucket !== undefined) buckets[rule.bucket].push(`${relativePath}:${ctx.lineNum}`);
      const recommendation = callbackAdvice(rule.code, ctx);
      findings.push({ code: rule.code, severity, message, file: relativePath, line: ctx.lineNum, ...(recommendation === undefined ? {} : { recommendation }) });
    }
  }

  return {
    isClean: findings.length === 0,
    reports: findings.map((finding) => finding.message),
    ...buckets,
    findings,
  };
}

/**
 * Detects floating promises, missing `await`, and callback-hell patterns in `.ts`, `.tsx`, `.mts`, `.cts` and `.jsx` files.
 *
 * Severity levels used: warning, error. `error` is for a bare `fetch`/`axios` call, a bare `request`/`query` call
 * that the code shows to return a promise, and an unhandled `new Promise`; `warning` is for a dropped call to an async function (same file, `this.method()`,
 * or a relative import) with or without arguments, a dropped `Promise.all/allSettled/race/any`, a `.then()`
 * chain nobody receives without a `.catch()`, and callback nesting. Whether a call returns a promise is
 * decided by declarations the guard can read, never by the name of an object's method.
 */
export class AsyncGuard extends BaseGuard {
  private options: AsyncAuditOptions;

  constructor(options: AsyncAuditOptions, context?: AuditContext) {
    super("async-guard", context);
    this.options = options;
  }

  /**
   * Execute.
   *
   * @returns Execute result
   */
  async execute(): Promise<AuditResult> {
    const result = performAsyncAuditInternal(this.options.targetPath);

    const issues = this.issuesFromFindings(result.findings, "Async Pattern Issue", "Use async/await and proper error handling");

    if (issues.length === 0) {
      return this.ok("No async/await issues detected");
    }

    return this.issues(issues, `Found ${issues.length} async issue(s)`);
  }
}

/**
 * @deprecated Use AsyncGuard class instead
 */
export function performAsyncAudit(targetPath: string): AsyncAuditResult {
  return performAsyncAuditInternal(targetPath);
}