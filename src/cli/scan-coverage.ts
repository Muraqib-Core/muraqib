import type { AuditReport } from "./types.js";
import type { ScanAuditMetadata } from "../core/types.js";

/**
 * Scan policy and per-scanner coverage of a report, when the scan layer ran.
 * Report modules are loosely typed for third-party guards; only the known scan metadata is read.
 *
 * @param report - Report built by the CLI
 * @returns The scan metadata, or `undefined` when the scan layer did not run
 */
export function scanMetadataOf(report: AuditReport): ScanAuditMetadata | undefined {
  const data = report.modules["scan"];
  if (typeof data !== "object" || data === null || !("scan" in data) || !data.scan) return undefined;
  return data.scan as ScanAuditMetadata;
}

/** Report modules are loosely typed for third-party guards; only read known scan metadata. */
export function scanCoverageLines(report: AuditReport): string[] {
  const scan = scanMetadataOf(report);
  if (scan === undefined) return [];
  const lines = [`Scan policy: ${scan.mode}; exit code: ${scan.exitCode}`];
  for (const coverage of scan.scannerCoverage) {
    lines.push(`${coverage.scanner}: ${coverage.status}`);
    if (coverage.scannedInputs.length) lines.push(`  Scanned: ${coverage.scannedInputs.join(", ")}`);
    if (coverage.skippedInputs.length) lines.push(`  Skipped: ${coverage.skippedInputs.join(", ")}`);
    for (const diagnostic of coverage.diagnostics) lines.push(`  Diagnostic: ${diagnostic}`);
  }
  return lines;
}
