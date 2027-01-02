/**
 * `useEffect(async () => { ... })`: the body moves into an `async` function inside a synchronous callback, which is
 * called with a `.catch()` that logs. Only a callback that returns no value is rewritten: a returned cleanup or value
 * would need a decision about how to hand it back to React.
 */
import { createRequire } from "node:module";
import type ts from "typescript";
import type { AgentIssue } from "../../../agent/types.js";
import type { PlanStep } from "../../types.js";
import type { ConsoleMethod } from "../console-rule.js";
import { linkRefusal, readIfExists } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult } from "../types.js";

const load = createRequire(import.meta.url);

const HOOKS: ReadonlySet<string> = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"]);
/** Name of the inner function. A callback that already uses it is left alone. */
const INNER = "runEffect";

interface Effect {
  callback: ts.ArrowFunction | ts.FunctionExpression;
  body: ts.Block;
  file: ts.SourceFile;
}

function hookName(api: typeof ts, callee: ts.Expression): string | undefined {
  if (api.isIdentifier(callee)) return callee.text;
  return api.isPropertyAccessExpression(callee) && callee.expression.getText() === "React" ? callee.name.text : undefined;
}

/** Why the called hook is not React's, judged by the file's imports. */
function foreignHook(api: typeof ts, file: ts.SourceFile, callee: ts.Expression): string | undefined {
  if (!api.isIdentifier(callee)) return undefined;
  for (const statement of file.statements) {
    if (!api.isImportDeclaration(statement) || !api.isStringLiteral(statement.moduleSpecifier)) continue;
    const from = statement.moduleSpecifier.text;
    const named = statement.importClause?.namedBindings;
    if (named !== undefined && api.isNamedImports(named) && named.elements.some((element) => element.name.text === callee.text) && from !== "react" && from !== "preact/hooks") return `${callee.text} is imported from ${from}, not from React`;
  }
  return undefined;
}

/** What in the callback's own body (nested functions aside) stops the rewrite. */
function blocker(api: typeof ts, callback: Effect["callback"], body: ts.Block): string | undefined {
  const own = !api.isArrowFunction(callback);
  // `rebound`: inside a function with its own `this` and `arguments`; an arrow function is not one.
  const visit = (node: ts.Node, nested: boolean, rebound: boolean): string | undefined => {
    if (api.isIdentifier(node) && node.text === INNER) return `it already uses the name ${INNER}`;
    if (!nested && api.isReturnStatement(node) && node.expression !== undefined) return "it returns a value (a cleanup, or something else) that an async function cannot hand to React";
    if (!rebound && own && (node.kind === api.SyntaxKind.ThisKeyword || (api.isIdentifier(node) && node.text === "arguments"))) return "it uses `this` or `arguments`";
    const inside = nested || api.isFunctionLike(node);
    const rebinds = rebound || (api.isFunctionLike(node) && !api.isArrowFunction(node)) || api.isClassLike(node);
    return api.forEachChild(node, (child) => visit(child, inside, rebinds));
  };
  return api.forEachChild(body, (child) => visit(child, false, false));
}

/** The async effect that starts on `line`, or why it is left alone. */
function findEffect(name: string, source: string, line: number): Effect | string {
  const api = load("typescript") as typeof ts;
  const file = api.createSourceFile(name, source, api.ScriptTarget.Latest, true);
  const found: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (api.isCallExpression(node) && HOOKS.has(hookName(api, node.expression) ?? "") && file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 === line) found.push(node);
    api.forEachChild(node, visit);
  };
  visit(file);
  const [call, other] = found;
  if (call === undefined || other !== undefined) return "the effect could not be told apart on its line: change it by hand";
  const callback = call.arguments[0];
  if (callback === undefined || !(api.isArrowFunction(callback) || api.isFunctionExpression(callback))) return "the effect's callback could not be read: change it by hand";
  if (callback.modifiers?.some((m) => m.kind === api.SyntaxKind.AsyncKeyword) !== true) return "the callback is not async";
  if (callback.parameters.length > 0 || callback.asteriskToken !== undefined || (api.isFunctionExpression(callback) && callback.name !== undefined)) return "the callback has parameters, a name or is a generator: change it by hand";
  if (!api.isBlock(callback.body)) return "the callback is a single expression, whose value it returns: change it by hand";
  if (callback.typeParameters !== undefined || /\/[/*]/.test(source.slice(callback.getStart(file), callback.body.getStart(file)))) return "the callback's signature has type parameters or a comment, which the rewrite would drop: change it by hand";
  if (/eslint-(?:disable|enable)/.test(source.slice(callback.body.getStart(file), callback.body.end))) return "the callback has an ESLint comment, which the rewrite would move away from its line: change it by hand";
  const foreign = foreignHook(api, file, call.expression);
  if (foreign !== undefined) return `${foreign}: change it by hand`;
  const why = blocker(api, callback, callback.body);
  return why === undefined ? { callback, body: callback.body, file } : `${why}: change it by hand`;
}

/** Start offsets of lines that are inside a multi-line string or template, whose text must not be indented. */
function literalLines(effect: Effect): (offset: number) => boolean {
  const api = load("typescript") as typeof ts;
  const ranges: [number, number][] = [];
  const visit = (node: ts.Node): void => {
    if (api.isStringLiteral(node) || api.isNoSubstitutionTemplateLiteral(node) || api.isTemplateExpression(node)) ranges.push([node.getStart(effect.file), node.end]);
    api.forEachChild(node, visit);
  };
  visit(effect.body);
  return (offset) => ranges.some(([start, end]) => offset > start && offset < end);
}

function indentOf(source: string, offset: number): string {
  return /^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", offset - 1) + 1))?.[0] ?? "";
}

function rewrite(source: string, effect: Effect, typed: boolean, log: ConsoleMethod): string {
  const { callback, body, file } = effect;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const open = body.getStart(file);
  const close = body.end - 1;
  const inner = source.slice(open + 1, close);
  const multiline = inner.includes("\n");
  // The closing brace gives the indentation only when it has its own line.
  const ownLine = source.slice(source.lastIndexOf("\n", close - 1) + 1, close).trim() === "";
  const outer = indentOf(source, multiline && ownLine ? close : callback.getStart(file));
  const first = multiline ? /\n([ \t]*)\S/.exec(inner)?.[1] : undefined;
  const unit = first !== undefined && first.length > outer.length && first.startsWith(outer) ? first.slice(outer.length) : "  ";
  const protectedLine = literalLines(effect);
  let moved: string;
  if (multiline) {
    let offset = open + 1;
    const lines = inner.split("\n").map((text, index) => {
      const start = offset;
      offset += text.length + 1;
      return index === 0 || text.trim() === "" || protectedLine(start) ? text : unit + text;
    });
    // The last segment is normally the indentation in front of the closing brace. When it holds code, the code stays.
    const last = lines[lines.length - 1] ?? "";
    if (last.trim() === "") lines[lines.length - 1] = "";
    moved = last.trim() === "" ? lines.join("\n") : `${lines.join("\n").trimEnd()}${eol}`;
  } else {
    moved = inner.trim() === "" ? eol : `${eol}${outer}${unit}${unit}${inner.trim()}${eol}`;
  }
  const param = typed ? "error: unknown" : "error";
  const replaced = `() => {${eol}${outer}${unit}const ${INNER} = async () => {${moved}${outer}${unit}};${eol}${outer}${unit}${INNER}().catch((${param}) => { console.${log}(error); });${eol}${outer}}`;
  return source.slice(0, callback.getStart(file)) + replaced + source.slice(callback.end);
}

function analyse(projectRoot: string, path: string | undefined, line: number | undefined): { file: string; source: string; effect: Effect } | string {
  if (path === undefined || line === undefined) return "the finding does not say where the effect is";
  const refusal = linkRefusal(projectRoot, path);
  if (refusal !== undefined) return refusal;
  const source = readIfExists(projectRoot, path);
  if (source === undefined) return "the file could not be read";
  const effect = findEffect(path, source, line);
  return typeof effect === "string" ? effect : { file: path, source, effect };
}

export class AsyncEffectFixer implements Fixer {
  readonly fixClass = "async-effect" as const;

  handles(issue: AgentIssue): boolean {
    return issue.module === "react-guard" && issue.code === "REACT_ASYNC_EFFECT";
  }

  screen(issue: AgentIssue, projectRoot: string): string | undefined {
    const found = analyse(projectRoot, issue.file, issue.line);
    return typeof found === "string" ? found : undefined;
  }

  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    return steps.map((step): FixerResult => {
      const found = analyse(context.projectRoot, step.file, step.line);
      if (typeof found === "string") return { kind: "skip", issueId: step.issueId, reason: found };
      const log = context.consoleMethod?.(found.file) ?? "error";
      if (log === "forbidden") return { kind: "skip", issueId: step.issueId, reason: "the project's ESLint config forbids console, and no other error handler can be chosen for you: change it by hand" };
      const content = rewrite(found.source, found.effect, /\.(?:ts|tsx|mts|cts)$/i.test(found.file), log);
      const title = `Make the effect at ${found.file}:${step.line ?? 0} synchronous and catch its errors`;
      return { kind: "fix", fix: { id: `${this.fixClass}|${title}`, fixClass: this.fixClass, title, resolves: [step.issueId], edits: [{ file: found.file, content }], warnings: [], removesSecret: false } };
    });
  }
}
