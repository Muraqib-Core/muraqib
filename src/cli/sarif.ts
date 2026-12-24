/**
 * SARIF 2.1.0 output (`--format sarif`), the exchange format read by code-scanning services and benchmark scorers.
 *
 * Only facts already in the report are written: one result per issue, with its code, severity, text and location.
 * Paths are relative to the project root through the `PROJECTROOT` base, so a report can be read on another machine.
 */
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SKIPPED_ISSUE_CODE } from "../core/base-guard.js";
import type { AuditIssue } from "../core/types.js";
import { toPosixPath } from "../utils/muraqib-ignore.js";
import { readPackageVersion } from "./package-version.js";
import type { AuditReport } from "./types.js";

const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";
const ROOT_BASE_ID = "PROJECTROOT";

/** The weakness each code stands for. A code without an entry is written without a CWE rather than with a guessed one. */
const CWE_BY_CODE: Readonly<Record<string, number>> = {
  SEC_SQL_CONCAT: 89,
  SEC_SQL_INJECTION: 89,
  SEC_EVAL_INPUT: 95,
  SEC_EXEC_INPUT: 78,
  SEC_NOSQL_INJECTION: 943,
  SEC_NOSQL_OPERATOR: 943,
  SEC_SSRF: 918,
  SEC_OPEN_REDIRECT: 601,
  SEC_XSS: 79,
  SEC_WEAK_HASH: 916,
  SEC_PLAINTEXT_PASSWORD: 256,
  SEC_SESSION_COOKIE: 614,
};

const LEVELS: Readonly<Record<AuditIssue["severity"], "error" | "warning" | "note">> = {
  critical: "error",
  error: "error",
  warning: "warning",
  info: "note",
};

interface SarifRule {
  id: string;
  shortDescription: { text: string };
  properties?: { tags: string[] };
}

function isIssue(value: unknown): value is AuditIssue {
  if (typeof value !== "object" || value === null) return false;
  const issue = value as Partial<Record<keyof AuditIssue, unknown>>;
  return typeof issue.code === "string" && typeof issue.message === "string" && typeof issue.title === "string" && typeof issue.severity === "string" && Object.hasOwn(LEVELS, issue.severity);
}

/** The issues of every module of a report, in module order. */
function reportIssues(report: AuditReport): AuditIssue[] {
  return Object.values(report.modules).flatMap((module) => {
    const issues = (module as { issues?: unknown } | null)?.issues;
    return Array.isArray(issues) ? issues.filter(isIssue) : [];
  });
}

/** Each path segment percent-encoded, so a `#`, `?` or space in a file name stays part of the path. */
function encodePath(path: string): string {
  return toPosixPath(path).split("/").map(encodeURIComponent).join("/");
}

function artifactLocation(projectRoot: string, file: string): { uri: string; uriBaseId?: string } {
  const inside = isAbsolute(file) ? relative(projectRoot, file) : file;
  if (isAbsolute(inside) || toPosixPath(inside).startsWith("../")) return { uri: pathToFileURL(resolve(projectRoot, file)).href };
  return { uri: encodePath(inside), uriBaseId: ROOT_BASE_ID };
}

function sarifLocations(projectRoot: string, location: AuditIssue["location"]): object[] {
  if (location?.file === undefined || location.file === "") return [];
  const { line, column } = location;
  const hasLine = line !== undefined && line > 0;
  const region = hasLine ? { region: { startLine: line, ...(column !== undefined && column > 0 ? { startColumn: column } : {}) } } : {};
  return [{ physicalLocation: { artifactLocation: artifactLocation(projectRoot, location.file), ...region } }];
}

function sarifRule(issue: AuditIssue): SarifRule {
  const cwe = CWE_BY_CODE[issue.code];
  const tags = cwe === undefined ? {} : { properties: { tags: ["security", `external/cwe/cwe-${String(cwe).padStart(3, "0")}`] } };
  return { id: issue.code, shortDescription: { text: issue.title }, ...tags };
}

/**
 * Formats a report as SARIF 2.1.0.
 *
 * @param report - The audit report
 * @returns The SARIF log as JSON text. `executionSuccessful` is `false` when a guard crashed or a scanner failed, so an
 *   incomplete audit is never read as a clean one; a check that was skipped is written as `notApplicable`.
 */
export function formatSarif(report: AuditReport): string {
  const root = resolve(report.projectRoot);
  const issues = reportIssues(report);
  const rules = new Map<string, SarifRule>();
  for (const issue of issues) if (!rules.has(issue.code)) rules.set(issue.code, sarifRule(issue));
  const ruleIndex = new Map([...rules.keys()].map((code, index) => [code, index]));
  const failed = report.exitCode === 3 || issues.some((issue) => issue.code === "GUARD_ERROR");

  const results = issues.map((issue) => {
    const skipped = issue.code === SKIPPED_ISSUE_CODE;
    return {
      ruleId: issue.code,
      ruleIndex: ruleIndex.get(issue.code),
      ...(skipped ? { kind: "notApplicable", level: "none" } : { level: LEVELS[issue.severity] }),
      ...(report.baselined === undefined || report.baselined.updated ? {} : { baselineState: "new" }),
      message: { text: issue.message },
      locations: sarifLocations(root, issue.location),
    };
  });

  const log = {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: { driver: { name: "Muraqib", version: readPackageVersion(), informationUri: "https://github.com/Muraqib-Core/muraqib", rules: [...rules.values()] } },
        invocations: [{ executionSuccessful: !failed }],
        ...(report.baselined === undefined ? {} : { properties: { baseline: { hidden: report.baselined.issues, resolved: report.baselined.resolved } } }),
        originalUriBaseIds: { [ROOT_BASE_ID]: { uri: `${pathToFileURL(root).href.replace(/\/$/, "")}/` } },
        results,
      },
    ],
  };
  return JSON.stringify(log, null, 2);
}
