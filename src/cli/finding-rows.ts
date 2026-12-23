/** The findings of a report as flat rows, for the formats that list them one per line (HTML and CSV). */
import { FAIL_ON_LEVELS } from "../core/audit-exit-code.js";
import type { AuditReport } from "./types.js";

/** One finding, ready to be escaped by the format that prints it. */
export interface FindingRow {
  module: string;
  severity: string;
  code: string;
  file: string;
  line: string;
  message: string;
  recommendation: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/**
 * @param modules - Module results of a report
 * @returns Every finding, most severe first, in the order the modules reported them within a severity
 */
export function findingRows(modules: AuditReport["modules"]): FindingRow[] {
  const rows = Object.entries(modules).flatMap(([module, data]) => {
    const issues: unknown = isRecord(data) ? data["issues"] : undefined;
    if (!Array.isArray(issues)) return [];
    return issues.filter(isRecord).map((issue) => {
      const location = isRecord(issue["location"]) ? issue["location"] : {};
      return {
        module,
        severity: text(issue["severity"]),
        code: text(issue["code"]),
        file: text(location["file"]),
        line: text(location["line"]),
        message: text(issue["message"]),
        recommendation: text(issue["recommendation"]),
      };
    });
  });
  const order: readonly string[] = FAIL_ON_LEVELS;
  return rows.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}
