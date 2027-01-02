/**
 * The deprecated `Buffer(...)` and `new Buffer(...)` constructor. Only a call whose argument says what it builds is
 * rewritten: a string literal becomes `Buffer.from`, a whole number becomes `Buffer.alloc` (both behave as the
 * constructor did on every supported Node). With anything else the type of the value is not known, so the whole
 * file is left to a person: the audit reports the API once per file, and half a file is not a fix.
 */
import { createRequire } from "node:module";
import type ts from "typescript";
import type { AgentIssue } from "../../../agent/types.js";
import type { PlanStep } from "../../types.js";
import { linkRefusal, readIfExists } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult } from "../types.js";

const load = createRequire(import.meta.url);

type Form = "new Buffer()" | "Buffer()";

function formOf(message: string): Form | undefined {
  return /: (new Buffer\(\)|Buffer\(\)) -> /.exec(message)?.[1] as Form | undefined;
}

/** A replacement of `source.slice(start, end)` by `text`. */
interface Edit {
  start: number;
  end: number;
  text: string;
}

/** True when the file gives the name `Buffer` to something that is not Node's. */
function declaresOwnBuffer(api: typeof ts, file: ts.SourceFile): boolean {
  // Every kind of node that can give something a name.
  const declaring = [api.isImportSpecifier, api.isImportClause, api.isNamespaceImport, api.isImportEqualsDeclaration, api.isVariableDeclaration, api.isBindingElement, api.isParameter, api.isFunctionDeclaration, api.isFunctionExpression, api.isClassDeclaration, api.isClassExpression, api.isModuleDeclaration, api.isEnumDeclaration];
  const visit = (node: ts.Node): true | undefined => {
    const name = declaring.some((is) => is(node)) ? (node as ts.NamedDeclaration).name : undefined;
    if (name !== undefined && api.isIdentifier(name) && name.text === "Buffer") {
      let owner: ts.Node = node;
      while (!api.isImportDeclaration(owner) && !api.isSourceFile(owner)) owner = owner.parent;
      const from = api.isImportDeclaration(owner) && api.isStringLiteral(owner.moduleSpecifier) ? owner.moduleSpecifier.text : undefined;
      if (from !== "buffer" && from !== "node:buffer") return true;
    }
    return api.forEachChild(node, visit);
  };
  return api.forEachChild(file, visit) === true;
}

/** `Buffer.from` or `Buffer.alloc` for these arguments, or `undefined` when they do not say which. */
function replacementFor(api: typeof ts, args: readonly ts.Expression[]): "Buffer.from" | "Buffer.alloc" | undefined {
  const [first, second, ...rest] = args;
  if (first === undefined || rest.length > 0) return undefined;
  if (api.isStringLiteralLike(first)) return second === undefined || api.isStringLiteralLike(second) ? "Buffer.from" : undefined;
  return second === undefined && api.isNumericLiteral(first) && Number.isInteger(Number(first.text)) ? "Buffer.alloc" : undefined;
}

/** The edits that replace every call of `form` in the file, or why the file is left alone. */
function analyse(name: string, source: string, form: Form): Edit[] | string {
  const api = load("typescript") as typeof ts;
  const file = api.createSourceFile(name, source, api.ScriptTarget.Latest, true);
  if (declaresOwnBuffer(api, file)) return "the file has its own `Buffer`, which may not be Node's: change it by hand";
  const edits: Edit[] = [];
  let unknown: number | undefined;
  let commented: number | undefined;
  const visit = (node: ts.Node): void => {
    const call = form === "new Buffer()" ? (api.isNewExpression(node) ? node : undefined) : api.isCallExpression(node) ? node : undefined;
    if (call !== undefined && api.isIdentifier(call.expression) && call.expression.text === "Buffer") {
      const text = replacementFor(api, call.arguments ?? []);
      const line = file.getLineAndCharacterOfPosition(call.getStart(file)).line + 1;
      if (/\/[/*]/.test(source.slice(call.getStart(file), call.expression.end))) commented ??= line;
      else if (text === undefined || call.typeArguments !== undefined) unknown ??= line;
      else edits.push({ start: call.getStart(file), end: call.expression.end, text });
    }
    api.forEachChild(node, visit);
  };
  visit(file);
  if (commented !== undefined) return `the ${form} call on line ${commented} has a comment inside it, which the rewrite would drop: change the file by hand`;
  if (unknown !== undefined) return `the argument of ${form} on line ${unknown} is not a string or number literal, so Buffer.from and Buffer.alloc cannot be told apart: change the file by hand`;
  return edits.length > 0 ? edits : `no ${form} call could be located in the parsed file: change it by hand`;
}

/** The source of a finding's file and the edits for it, or why nothing is done. */
function plan(projectRoot: string, issue: { file?: string | undefined; message: string }): { file: string; source: string; edits: Edit[] } | string {
  const form = formOf(issue.message);
  if (form === undefined || issue.file === undefined) return "the finding does not say which file or call";
  const refusal = linkRefusal(projectRoot, issue.file);
  if (refusal !== undefined) return refusal;
  const source = readIfExists(projectRoot, issue.file);
  if (source === undefined) return "the file could not be read";
  const edits = analyse(issue.file, source, form);
  return typeof edits === "string" ? edits : { file: issue.file, source, edits };
}

export class DeprecatedBufferFixer implements Fixer {
  readonly fixClass = "deprecated-buffer" as const;

  handles(issue: AgentIssue): boolean {
    return issue.module === "dependency-guard" && issue.code === "DEPENDENCY_DEPRECATED_API" && formOf(issue.message) !== undefined;
  }

  screen(issue: AgentIssue, projectRoot: string): string | undefined {
    const planned = plan(projectRoot, issue);
    return typeof planned === "string" ? planned : undefined;
  }

  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    // One file can carry both forms; each is its own finding and its own fix, and the next round sees the edited file.
    return steps.map((step): FixerResult => {
      const planned = plan(context.projectRoot, { file: step.file, message: step.detail ?? "" });
      if (typeof planned === "string") return { kind: "skip", issueId: step.issueId, reason: planned };
      const content = [...planned.edits].sort((a, b) => b.start - a.start).reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), planned.source);
      const title = `Replace ${formOf(step.detail ?? "") ?? "Buffer()"} with Buffer.from/Buffer.alloc in ${planned.file}`;
      return { kind: "fix", fix: { id: `${this.fixClass}|${title}`, fixClass: this.fixClass, title, resolves: [step.issueId], edits: [{ file: planned.file, content }], warnings: [], removesSecret: false } };
    });
  }
}
