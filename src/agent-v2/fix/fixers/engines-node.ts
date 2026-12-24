import { readFileSync } from "node:fs";
import type { AgentIssue } from "../../../agent/types.js";
import type { PlanStep } from "../../types.js";
import { decideEnginesRange, type EnginesDecision } from "../engines-range.js";
import { eolOf, indentOf } from "../json-text.js";
import { linkRefusal, resolveInside } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult } from "../types.js";

const PACKAGE_JSON = "package.json";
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
 * @param range - The range to write (see {@link decideEnginesRange})
 * @returns The new text, or why it cannot be written
 */
export function addEnginesNode(source: string, range: string): EnginesEdit {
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
  const block = `${unit}"engines": {${eol}${unit}${unit}"node": ${JSON.stringify(range)}${eol}${unit}}`;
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

function readPackage(root: string): string | undefined {
  try {
    return readFileSync(resolveInside(root, PACKAGE_JSON), "utf-8");
  } catch {
    return undefined;
  }
}

/** The new `package.json` text and the range in it, or why the field is left to a person. */
function planEdit(source: string, projectRoot: string): { ok: true; content: string; decision: EnginesDecision & { ok: true } } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    parsed = undefined;
  }
  // The edit is checked first, so a package.json that cannot be edited gets that reason; the range is filled in after.
  const editable = addEnginesNode(source, "0");
  if (!editable.ok || !isObject(parsed)) return { ok: false, reason: editable.ok ? "package.json is not a JSON object" : editable.reason };
  const decision = decideEnginesRange(projectRoot, parsed);
  if (!decision.ok) return decision;
  const edit = addEnginesNode(source, decision.range);
  return edit.ok ? { ok: true, content: edit.content, decision } : edit;
}

/**
 * Fixer for `CONFIG_MISSING_CONFIG` about `engines.node` (the audit's rule: no Node.js version in `package.json`;
 * checked against the real audit, which types the package.json rules `missing_config`).
 * It adds `"engines": { "node": "<range>" }` with {@link addEnginesNode}. It never edits an existing `engines` object.
 * The range is DERIVED from the project's version files, Dockerfiles, CI configuration and dependencies
 * ({@link decideEnginesRange}); with no reliable source, or sources that disagree, the issue stays manual. The
 * verification gate checks the audit and any `--verify-cmd`, not that the project runs on that range, so check it.
 */
export class EnginesNodeFixer implements Fixer {
  readonly fixClass = "config-engines" as const;

  handles(issue: AgentIssue): boolean {
    return configSettingOf(issue, "CONFIG_MISSING_CONFIG") === "engines.node" && issue.file === PACKAGE_JSON;
  }

  /**
   * Why `package.json` cannot be edited or no range can be derived, or `undefined`.
   *
   * @param _issue - The engines issue
   * @param projectRoot - Project folder
   * @param originalRoot - The real project when `projectRoot` is a temporary copy
   * @returns The reason shown on the plan's `why:` line
   */
  screen(_issue: AgentIssue, projectRoot: string, originalRoot?: string): string | undefined {
    const source = readPackage(projectRoot);
    if (source === undefined) return undefined;
    const planned = planEdit(source, originalRoot ?? projectRoot);
    return planned.ok ? undefined : planned.reason;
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
      const planned = planEdit(source, context.originalRoot ?? context.projectRoot);
      if (!planned.ok) return { kind: "skip", issueId: step.issueId, reason: planned.reason };
      if (index > 0) return { kind: "skip", issueId: step.issueId, reason: "same edit as the first engines step" };
      const { range, explanation } = planned.decision;
      return {
        kind: "fix",
        fix: {
          id: "config-engines|Add engines.node to package.json",
          fixClass: "config-engines",
          title: `Add "engines": { "node": "${range}" } to package.json (derived)`,
          resolves: steps.map((s) => s.issueId),
          edits: [{ file: PACKAGE_JSON, content: planned.content }],
          warnings: [`engines.node ${range}: ${explanation}. Check that your code runs on it`],
          removesSecret: false,
        },
      };
    });
  }
}
