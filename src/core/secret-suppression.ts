/**
 * What happens to a secret finding the project asked to suppress, with the `muraqib-ignore-secret` marker or with
 * `.muraqibignore`. Both live in the audited repository, so a pull request can add them: a suppressed finding is never
 * dropped. It stays listed by location (without the value), and in CI a critical secret keeps blocking.
 */
import type { AuditIssue } from "./types.js";

/** Code of a listed, non-blocking suppressed secret finding. */
export const SUPPRESSED_SECRET_CODE = "SECRET_SUPPRESSED";
/** Code of the warning that lists the files the secret scan could not read. */
export const SECRET_SCAN_INCOMPLETE_CODE = "SECRET_SCAN_INCOMPLETE";

/** What suppressed a finding. */
export type SuppressionMechanism = "muraqib-ignore-secret" | ".muraqibignore";

/** Values of `CI` that mean "not in CI". */
const NOT_CI: ReadonlySet<string> = new Set(["", "0", "false", "no", "off"]);

/**
 * Whether the audit runs in continuous integration: the `CI` variable is set to anything but an empty or false value.
 *
 * @param env - Environment variables (default: the process environment)
 * @returns `true` in CI
 */
export function isCiEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return !NOT_CI.has((env["CI"] ?? "").trim().toLowerCase());
}

/**
 * Whether a finding reports a leaked secret (the secret guard's findings and the committed `.env` values of the config guard).
 *
 * @param issue - Any finding
 * @returns `true` when ignoring it would hide a secret
 */
export function isSecretFinding(issue: AuditIssue): boolean {
  if (issue.code === "REACT_PUBLIC_ENV_SECRET" || issue.code === "CONFIG_EXPOSED_SECRET") return true;
  return issue.code.startsWith("SECRET_") && issue.code !== SUPPRESSED_SECRET_CODE && issue.code !== SECRET_SCAN_INCOMPLETE_CODE;
}

/**
 * Applies a suppression to a secret finding.
 *
 * @param issue - The finding the project asked to hide
 * @param by - The mechanism that asked
 * @param ci - Whether the audit runs in CI
 * @returns In CI, a critical finding unchanged apart from a note; otherwise an `info` entry naming the location only
 */
export function suppressSecretFinding(issue: AuditIssue, by: SuppressionMechanism, ci: boolean): AuditIssue {
  if (ci && issue.severity === "critical") {
    return { ...issue, message: `${issue.message} (${by} does not suppress a critical secret in CI)`, tags: [...issue.tags, "suppression-refused"] };
  }
  const { file, line } = issue.location ?? {};
  const where = file === undefined ? "an unknown location" : line === undefined ? file : `${file}:${line}`;
  return {
    ...issue,
    code: SUPPRESSED_SECRET_CODE,
    severity: "info",
    title: "Suppressed secret finding",
    message: `${issue.code} suppressed by ${by} at ${where}`,
    recommendation: "Check that it is not a real credential (rotate it if it is). `muraqib audit --no-ignore` reports it in full.",
    tags: [...issue.tags, "suppressed"],
  };
}
