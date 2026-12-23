import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentIssue } from "../../../agent/types.js";
import type { PlanStep } from "../../types.js";
import { linkRefusal, resolveInside } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult } from "../types.js";
import { eolOf } from "../json-text.js";
import { configSettingOf } from "./engines-node.js";

const TSCONFIG = "tsconfig.json";
/** Flags this fixer may flip, one per rule of the audit. Add a flag here only if the audit reports it when it is `false`. */
const FLIPPABLE: ReadonlySet<string> = new Set(["noImplicitAny"]);
/** Entry file of the compiler inside a project's `node_modules`, run with `node` so no `.cmd` shim (Windows) is needed. */
export const TSC_ENTRY = "node_modules/typescript/bin/tsc";

/** The type-check run before and after a flip: the project's own compiler, no emit, one diagnostic per line. */
export const TSC_COMMAND = `node ${TSC_ENTRY} --noEmit --pretty false`;

/** A `"key": value` pair found in JSONC text, with the position of the value. */
interface Pair {
  value: string;
  start: number;
  end: number;
}

/**
 * Every `"key": <literal>` pair of a JSONC text, wherever it sits, ignoring comments and string contents. Only a bare
 * literal value (`false`, `true`, a number) is returned; the scan never builds a tree, so the rest of the text is
 * not reinterpreted.
 */
function pairsOf(text: string, key: string): Pair[] {
  const found: Pair[] = [];
  const skipTrivia = (from: number): number => {
    let i = from;
    for (;;) {
      if (/\s/.test(text[i] ?? "x")) i += 1;
      else if (text.startsWith("//", i)) i = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
      else if (text.startsWith("/*", i)) i = text.indexOf("*/", i + 2) < 0 ? text.length : text.indexOf("*/", i + 2) + 2;
      else return i;
    }
  };
  let i = 0;
  while (i < text.length) {
    i = skipTrivia(i);
    if (text[i] !== '"') {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
    const name = text.slice(i + 1, j);
    i = j + 1;
    const colon = skipTrivia(i);
    if (name !== key || text[colon] !== ":") continue;
    const start = skipTrivia(colon + 1);
    const literal = /^[A-Za-z0-9_.+-]+/.exec(text.slice(start))?.[0];
    if (literal !== undefined) found.push({ value: literal, start, end: start + literal.length });
  }
  return found;
}

/** Text with the one `"flag": false` of a tsconfig turned into `true`, or why that cannot be done by a text edit. */
export type FlagEdit = { ok: true; content: string } | { ok: false; reason: string };

/**
 * Turns `"<flag>": false` into `"<flag>": true` IN PLACE. Comments, indentation, CRLF and every other byte stay.
 * It refuses when the flag is not written once in this file (it may come from an `extends` base, which is not edited)
 * and when its value is not literally `false`.
 *
 * @param source - Text of `tsconfig.json` (JSONC)
 * @param flag - Compiler option name
 * @returns The new text, or the reason
 */
export function enableFlag(source: string, flag: string): FlagEdit {
  const pairs = pairsOf(source, flag);
  if (pairs.length === 0) return { ok: false, reason: `"${flag}" is not written in tsconfig.json (it may come from an extended config): change it where it is set` };
  const [only] = pairs;
  if (pairs.length > 1 || only === undefined) return { ok: false, reason: `"${flag}" appears ${pairs.length} times in tsconfig.json: change it by hand` };
  if (only.value !== "false") return { ok: false, reason: `"${flag}" is not literally false in tsconfig.json: change it by hand` };
  return { ok: true, content: `${source.slice(0, only.start)}true${source.slice(only.end)}` };
}

/**
 * Adds `"<flag>": true` as the FIRST member of a multi-line `compilerOptions` object, with the indentation and line ending
 * of the file. Refuses when the flag is already written anywhere in the file, when `compilerOptions` is not found exactly
 * once or is empty or on one line, so nothing is guessed. Comments and every other byte stay.
 *
 * @param source - Text of `tsconfig.json` (JSONC)
 * @param flag - Compiler option name
 * @returns The new text, or the reason
 */
export function addFlag(source: string, flag: string): FlagEdit {
  if (pairsOf(source, flag).length > 0) return { ok: false, reason: `"${flag}" is already written in tsconfig.json` };
  const opened = [...source.matchAll(/"compilerOptions"\s*:\s*\{[ \t]*(\r?\n)([ \t]+)(?=\S)/g)];
  const [only] = opened;
  if (opened.length !== 1 || only === undefined || only.index === undefined) return { ok: false, reason: 'tsconfig.json has no multi-line "compilerOptions" the agent can add to safely' };
  const indent = only[2] ?? "";
  const at = only.index + only[0].length;
  const next = source.slice(at);
  if (next.startsWith("}")) return { ok: false, reason: '"compilerOptions" is empty: add the flag by hand' };
  const edited = `${source.slice(0, at)}"${flag}": true,${eolOf(source)}${indent}${next}`;
  return pairsOf(edited, flag).length === 1 ? { ok: true, content: edited } : { ok: false, reason: `could not add "${flag}" safely` };
}

/** True when `strict` is the issue and the file does not write `noImplicitAny` at all, so the one flag can be added on its own. */
function canAddNoImplicitAny(source: string | undefined): boolean {
  return source !== undefined && pairsOf(source, "noImplicitAny").length === 0 && addFlag(source, "noImplicitAny").ok;
}

function readTsconfig(root: string): string | undefined {
  try {
    return readFileSync(resolveInside(root, TSCONFIG), "utf-8");
  } catch {
    return undefined;
  }
}

/** Why `strict` is never touched, shown on the plan's `why:` line. */
export const STRICT_REASON =
  'the agent never changes "strict": it switches on every strict check at once and can add hundreds of errors. Enable the flags one at a time, "noImplicitAny" first, and fix the errors each one reports';

const NO_COMPILER = (flag: string): string => `typescript is not installed in node_modules, so the agent cannot try "${flag}": run npm install, or enable it by hand and run tsc --noEmit`;

/** The flag an audit issue is about, when it is a tsconfig rule of this fixer. */
function flagOf(issue: AgentIssue): string | undefined {
  return issue.file === TSCONFIG ? configSettingOf(issue, "CONFIG_UNSAFE_SETTING") : undefined;
}

/** True when the real project has its own TypeScript compiler to try the flag with. */
function hasCompiler(root: string): boolean {
  return existsSync(join(root, TSC_ENTRY));
}

/**
 * Fixer for tsconfig safety flags reported as `CONFIG_UNSAFE_SETTING` (today: `noImplicitAny` written as `false`).
 * The edit is a one-word text change, and it is only kept when the verification gate agrees: the audit must be clean
 * AND the project's own `tsc --noEmit` must print no more errors than before ({@link ProposedFix.typeCheck}). A flip that
 * adds errors is rejected as "left manual" with the number it would add; nothing is written.
 *
 * `strict` itself is never changed: the plan shows it as manual with {@link STRICT_REASON}, except that when `noImplicitAny` is
 * not written in the file the agent adds that one flag (see `addNoImplicitAny`). The audit reports
 * `noImplicitAny` only when it is written as `false`; a project that merely omits it is reached through its `strict` finding.
 */
export class TsconfigFlagFixer implements Fixer {
  readonly fixClass = "tsconfig-flag" as const;

  handles(issue: AgentIssue): boolean {
    const flag = flagOf(issue);
    return flag !== undefined && (flag === "strict" || FLIPPABLE.has(flag));
  }

  /**
   * Why this tsconfig issue is left to a person: `strict` always, a flag that is not editable in this file, or no
   * compiler installed to try it with.
   *
   * @param issue - A tsconfig `CONFIG_UNSAFE_SETTING` issue
   * @param projectRoot - Working project (may be a temp copy, which has no `node_modules`)
   * @param originalRoot - The real project, where the compiler is looked for
   * @returns The reason, or `undefined` when the flip can be tried
   */
  screen(issue: AgentIssue, projectRoot: string, originalRoot?: string): string | undefined {
    const flag = flagOf(issue);
    const refusal = linkRefusal(projectRoot, TSCONFIG);
    if (refusal !== undefined) return refusal;
    const source = readTsconfig(projectRoot);
    if (flag === "strict" && canAddNoImplicitAny(source)) return hasCompiler(originalRoot ?? projectRoot) ? undefined : NO_COMPILER("noImplicitAny");
    if (flag === undefined || !FLIPPABLE.has(flag)) return STRICT_REASON;
    if (source === undefined) return undefined;
    const edit = enableFlag(source, flag);
    if (!edit.ok) return edit.reason;
    return hasCompiler(originalRoot ?? projectRoot) ? undefined : NO_COMPILER(flag);
  }

  /**
   * Proposes one flip per flippable step; the session then verifies it with the audit and the compiler.
   *
   * @param steps - Auto-fixable `tsconfig-flag` steps
   * @param context - Project root
   * @returns A fix per flag, or a skip with the reason
   */
  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    const source = readTsconfig(context.projectRoot);
    return steps.map((step): FixerResult => {
      const flag = step.title.split(" › ")[1]?.trim();
      if (flag === "strict" && canAddNoImplicitAny(source)) return this.addNoImplicitAny(step, source ?? "", context);
      if (flag === undefined || !FLIPPABLE.has(flag)) return { kind: "skip", issueId: step.issueId, reason: STRICT_REASON };
      if (source === undefined) return { kind: "skip", issueId: step.issueId, reason: linkRefusal(context.projectRoot, TSCONFIG) ?? "cannot read tsconfig.json" };
      const edit = enableFlag(source, flag);
      if (!edit.ok) return { kind: "skip", issueId: step.issueId, reason: edit.reason };
      if (!hasCompiler(context.originalRoot ?? context.projectRoot)) return { kind: "skip", issueId: step.issueId, reason: `typescript is not installed in node_modules, so "${flag}" cannot be tried` };
      return {
        kind: "fix",
        fix: {
          id: `tsconfig-flag|Enable ${flag} in tsconfig.json`,
          fixClass: "tsconfig-flag",
          title: `Enable "${flag}" in tsconfig.json`,
          resolves: [step.issueId],
          edits: [{ file: TSCONFIG, content: edit.content }],
          warnings: [`from now on code is checked for ${flag}: code that breaks it will fail tsc`],
          removesSecret: false,
          typeCheck: { command: TSC_COMMAND, label: flag },
        },
      };
    });
  }

  /**
   * The `strict` finding with no `noImplicitAny` written: the agent still never touches `strict`, but it can add the one
   * flag that is usually the first step towards it. The audit finding does NOT go away (strict stays off), so the fix
   * claims to resolve nothing and says so; it is kept only when the compiler reports no more errors than before.
   */
  private addNoImplicitAny(step: PlanStep, source: string, context: FixContext): FixerResult {
    const edit = addFlag(source, "noImplicitAny");
    if (!edit.ok) return { kind: "skip", issueId: step.issueId, reason: edit.reason };
    if (!hasCompiler(context.originalRoot ?? context.projectRoot)) return { kind: "skip", issueId: step.issueId, reason: NO_COMPILER("noImplicitAny") };
    return {
      kind: "fix",
      fix: {
        id: "tsconfig-flag|Add noImplicitAny to tsconfig.json",
        fixClass: "tsconfig-flag",
        title: 'Add "noImplicitAny": true to tsconfig.json (strict stays off)',
        resolves: [],
        edits: [{ file: TSCONFIG, content: edit.content }],
        warnings: ['"strict" is NOT enabled and its finding stays: this only turns on noImplicitAny, one step towards it', "from now on code is checked for noImplicitAny: code that breaks it will fail tsc"],
        removesSecret: false,
        typeCheck: { command: TSC_COMMAND, label: "noImplicitAny" },
      },
    };
  }
}
