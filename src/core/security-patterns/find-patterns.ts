import { SECURITY_MARKER } from "../../utils/muraqib-ignore.js";
import { evalExecRule } from "./eval-exec-rule.js";
import { passwordRule } from "./password-rules.js";
import { sessionCookieRule } from "./session-cookie-rule.js";
import { createSourceView } from "./source-view.js";
import { sqlRule } from "./sql-rule.js";
import { tlsRule } from "./tls-rule.js";
import { weakSecretRule } from "./weak-secret-rule.js";
import { nosqlRule, urlRule, weakHashRule, xssRule } from "./web-rules.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

/** The rules, in the order they were added. */
const RULES: readonly SecurityRule[] = [tlsRule, weakSecretRule, evalExecRule, sqlRule, nosqlRule, urlRule, xssRule, weakHashRule, passwordRule, sessionCookieRule];

/** Cheap check before any parsing: a file with none of these words cannot hold a finding. */
const WORTH_PARSING = /rejectUnauthorized|NODE_TLS_REJECT|secret|jwt|jsonwebtoken|eval|exec|spawn|\.query\s*\(|\.raw\s*\(|Unsafe\s*\(|\$where|mongo|marsdb|monk|fetch|axios|got|needle|superagent|https?\.|redirect|bypassSecurityTrust|createHash|\.send\s*\(|\.write\s*\(|\.end\s*\(|md5|sha1|autoescape|noEscape|passw|passwd|pwd|\.pass\b|express-session/i;

/** The same for code compiled by `Function` or `vm`; the case counts, or every `function (` would qualify. */
const COMPILES_CODE = /\bFunction\s*\(|\bvm\b/;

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
  if (rules.length === 0 || !(WORTH_PARSING.test(content) || COMPILES_CODE.test(content))) return [];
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
