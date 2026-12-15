import { SECURITY_MARKER } from "../../utils/muraqib-ignore.js";
import { createSourceView, type SourceView } from "./source-view.js";
import type { SecurityPatternFinding } from "./types.js";

/** A rule reads one file's view and returns what it found; the dispatcher handles markers, ordering and duplicates. */
export type SecurityRule = (view: SourceView) => SecurityPatternFinding[];

/** The rules, in the order they were added. */
const RULES: readonly SecurityRule[] = [];

/** Cheap check before any parsing: a file with none of these words cannot hold a finding. */
const WORTH_PARSING = /rejectUnauthorized|NODE_TLS_REJECT|secret|jwt|eval|exec|spawn|\.query\s*\(|\.raw\s*\(|Unsafe\s*\(/i;

/**
 * Finds the insecure patterns in one file.
 *
 * @param content - The file's text (LF or CRLF)
 * @param file - File name (its extension decides whether JSX text is blanked)
 * @param rules - The rules to run (every rule of the guard by default)
 * @returns One finding per rule and line, in line order. Text in comments, strings and JSX text does not count; a
 *   finding whose line (or the line above) carries `muraqib-ignore-security` is skipped.
 */
export function findSecurityPatterns(content: string, file: string, rules: readonly SecurityRule[] = RULES): SecurityPatternFinding[] {
  if (rules.length === 0 || !WORTH_PARSING.test(content)) return [];
  const view = createSourceView(content, file);
  const rawLines = content.split("\n");
  const seen = new Set<string>();
  const found: SecurityPatternFinding[] = [];
  for (const rule of rules) {
    for (const finding of rule(view)) {
      const key = `${finding.code}:${finding.line}`;
      const marked = (rawLines[finding.line - 1] ?? "").includes(SECURITY_MARKER) || (rawLines[finding.line - 2] ?? "").includes(SECURITY_MARKER);
      if (marked || seen.has(key)) continue;
      seen.add(key);
      found.push(finding);
    }
  }
  return found.sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));
}
