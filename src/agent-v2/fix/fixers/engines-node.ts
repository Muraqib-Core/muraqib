import { readFileSync } from "node:fs";
import type { AgentIssue } from "../../../agent/types.js";
import type { PlanStep } from "../../types.js";
import { deriveEnginesRange, FALLBACK_ENGINES_NODE, type EnginesDerivation } from "../engines-range.js";
import { eolOf, indentOf } from "../json-text.js";
import { linkRefusal, resolveInside } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult } from "../types.js";

const PACKAGE_JSON = "package.json";
/** The range written only when no dependency sets a minimum (see {@link deriveEnginesRange}). */
export const DEFAULT_ENGINES_NODE = FALLBACK_ENGINES_NODE;

/** Why `package.json` text cannot be edited safely, or the new text. */
export type EnginesEdit = { ok: true; content: string } | { ok: false; reason: string };

/** True for a value that is a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Adds `"engines": { "node": "<range>" }` as the LAST key of the top-level object of `source`, as text, so every other
 * byte stays as it was: indentation (spaces or tabs), line endings (CRLF or LF), the final newline and the order of the
 * existing keys. Nothing is parsed and printed again.
 *
 * It refuses (with a reason) when the text is not valid JSON, when `engines` is already there (a missing `node` inside an
 * existing `engines` is left to a person), or when the file has no indentation to copy (a one-line file).
 *
 * @param source - Current `package.json` text
 * @param range - The range to write; by default the one {@link deriveEnginesRange} chooses for this file
 * @returns The new text, or why it cannot be written
 */
export function addEnginesNode(source: string, range?: string): EnginesEdit {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, reason: "package.json is not valid JSON: fix it first" };
  }
  if (!isObject(parsed)) return { ok: false, reason: "package.json is not a JSON object" };
  if ("engines" in parsed) return { ok: false, reason: 'package.json already has an "engines" field without a node range: add "node" to it by hand' };
  const unit = indentOf(source);
  if (unit === undefined) return { ok: false, reason: "package.json has no indentation to copy (it is on one line): add the field by hand" };
  const eol = eolOf(source);
  const close = source.lastIndexOf("}");
  const head = source.slice(0, close).replace(/\s+$/, "");
  const empty = head.endsWith("{");
  const value = range ?? deriveEnginesRange(parsed).range;
  const block = `${unit}"engines": {${eol}${unit}${unit}"node": ${JSON.stringify(value)}${eol}${unit}}`;
  const content = `${head}${empty ? "" : ","}${eol}${block}${eol}${source.slice(close)}`;
  try {
    JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, reason: "the edited package.json would not be valid JSON: add the field by hand" };
  }
  return { ok: true, content };
}

/** Separator the config guard writes between the file and the setting in an issue title. */
const SETTING_SEPARATOR = " › ";

/**
 * The setting an agent issue of `config-guard` is about (`engines.node`, `noImplicitAny`, ...), read from its title
 * (`Configuration Issue: package.json › engines.node`). The tags are not used: the agent layer sorts them. Which code
 * carries the setting depends on the rule set: package.json rules are typed `missing_config` (`CONFIG_MISSING_CONFIG`),
 * tsconfig rules `unsafe_setting` (`CONFIG_UNSAFE_SETTING`), so the caller names the code.
 */
export function configSettingOf(issue: AgentIssue, code: "CONFIG_MISSING_CONFIG" | "CONFIG_UNSAFE_SETTING"): string | undefined {
  if (issue.module !== "config-guard" || issue.code !== code) return undefined;
  const at = issue.title.indexOf(SETTING_SEPARATOR);
  return at < 0 ? undefined : issue.title.slice(at + SETTING_SEPARATOR.length).trim();
}

/** The derivation for the package.json text, or undefined when it is not a JSON object. */
function derivationOf(source: string): EnginesDerivation | undefined {
  try {
    const parsed: unknown = JSON.parse(source.replace(/^\uFEFF/, ""));
    return isObject(parsed) ? deriveEnginesRange(parsed) : undefined;
  } catch {
    return undefined;
  }
}

function readPackage(root: string): string | undefined {
  try {
    return readFileSync(resolveInside(root, PACKAGE_JSON), "utf-8");
  } catch {
    return undefined;
  }
}

/**
 * Fixer for `CONFIG_MISSING_CONFIG` about `engines.node` (the audit's rule: no Node.js version in `package.json`;
 * checked against the real audit, which types the package.json rules `missing_config`).
 * It adds `"engines": { "node": "<range>" }` with {@link addEnginesNode}. It never edits an existing `engines` object.
 * The range is DERIVED from the project's dependencies ({@link deriveEnginesRange}: Vite and Next.js are known); when no
 * dependency sets a minimum it writes {@link DEFAULT_ENGINES_NODE} and the plan says it is a fallback. The verification
 * gate checks the audit and any `--verify-cmd`, not that the project runs on that range, so check it.
 */
export class EnginesNodeFixer implements Fixer {
  readonly fixClass = "config-engines" as const;

  handles(issue: AgentIssue): boolean {
    return configSettingOf(issue, "CONFIG_MISSING_CONFIG") === "engines.node" && issue.file === PACKAGE_JSON;
  }

  /**
   * Why `package.json` cannot be edited, or `undefined` when it can.
   *
   * @param _issue - The engines issue
   * @param projectRoot - Project folder
   * @returns The reason shown on the plan's `why:` line
   */
  screen(_issue: AgentIssue, projectRoot: string): string | undefined {
    const source = readPackage(projectRoot);
    if (source === undefined) return undefined;
    const edit = addEnginesNode(source);
    return edit.ok ? undefined : edit.reason;
  }

  /**
   * Proposes one edit of `package.json`.
   *
   * @param steps - Auto-fixable `config-engines` steps
   * @param context - Project root
   * @returns One fix for the first step, a skip for any other
   */
  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    const source = readPackage(context.projectRoot);
    return steps.map((step, index): FixerResult => {
      if (source === undefined) return { kind: "skip", issueId: step.issueId, reason: linkRefusal(context.projectRoot, PACKAGE_JSON) ?? "cannot read package.json" };
      const derivation = derivationOf(source);
      const edit = addEnginesNode(source, derivation?.range);
      if (!edit.ok || derivation === undefined) return { kind: "skip", issueId: step.issueId, reason: edit.ok ? "package.json is not a JSON object" : edit.reason };
      if (index > 0) return { kind: "skip", issueId: step.issueId, reason: "same edit as the first engines step" };
      return {
        kind: "fix",
        fix: {
          id: "config-engines|Add engines.node to package.json",
          fixClass: "config-engines",
          title: `Add "engines": { "node": "${derivation.range}" } to package.json (${derivation.origin})`,
          resolves: steps.map((s) => s.issueId),
          edits: [{ file: PACKAGE_JSON, content: edit.content }],
          warnings: [`engines.node ${derivation.range}: ${derivation.explanation}. Check that your code runs on it`],
          removesSecret: false,
        },
      };
    });
  }
}
