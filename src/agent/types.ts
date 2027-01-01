import type { FailOnLevel } from "../core/audit-exit-code.js";
import type { ScanAuditMetadata } from "../core/types.js";
import type { NotAnalysedSummary } from "../orchestrator/not-analysed.js";
import type { UncheckedPackages } from "../orchestrator/project-packages.js";
import type { SkippedSummary } from "../utils/skipped-files.js";

/**
 * Agent-facing report model: a small, stable, deterministic JSON contract that LLM agents
 * (Claude Code, Cursor, MCP clients, custom pipelines) can parse without scraping terminal text.
 */

export const AGENT_REPORT_SCHEMA_VERSION = "1.3" as const;

export type AgentSeverity = "critical" | "error" | "warning" | "info";

export interface AgentIssue {
  /** Stable fingerprint of module + code + location + message; identical across runs. */
  id: string;
  module: string;
  code: string;
  severity: AgentSeverity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  column?: number;
  recommendation?: string;
  tags: string[];
}

export interface AgentModuleSummary {
  name: string;
  status: "ok" | "issues" | "warning" | "error";
  issueCount: number;
  scan?: ScanAuditMetadata;
}

export interface AgentReport {
  schemaVersion: typeof AGENT_REPORT_SCHEMA_VERSION;
  /** False only when the audit itself could not run; findings do not make `ok` false. */
  ok: boolean;
  /** "fail" when any critical/error issue exists (or any issue at or above `failOn`; `failOnWarning` is `failOn: "warning"`). */
  verdict: "pass" | "fail";
  exitCode?: 0 | 1 | 3;
  projectRoot: string;
  summary: Record<AgentSeverity, number> & { total: number };
  modules: AgentModuleSummary[];
  /** Sorted by severity, then module, file, line - deterministic order. */
  issues: AgentIssue[];
  /** Number of issues dropped by `maxIssues`; 0 when nothing was truncated. */
  truncated: number;
  /** Present only when `.muraqibignore` hid something: issues dropped and distinct files they were in. */
  ignored?: { issues: number; files: number };
  /** Present only when some source files could not be analysed: how many, and per reason (`tooLarge`, `longLine`, `unreadable`, `undecodable`, `outsideProject`). Added in 1.2. */
  skipped?: SkippedSummary;
  /** Present only when a module did not analyse some project source files: per module, `files` and per-extension counts (`async-guard: { files: 12, extensions: { js: 12 } }`). Not an issue and not counted. Added in 1.3. */
  notAnalysed?: NotAnalysedSummary;
  /** The apps of a project without a root `package.json`, relative to the root; absent for a single app. Information, never an issue. */
  apps?: string[];
  /** Present only when nested packages exist whose `package.json` and `tsconfig.json` were not checked. Information, never an issue. */
  uncheckedPackages?: UncheckedPackages;
  aiAdvisory?: string;
  error?: string;
}

export interface AgentAuditOptions {
  projectRoot?: string | undefined;
  /** Module-name filters, e.g. ["security", "memory"]. */
  modules?: string[] | undefined;
  /** Module-name filters to leave out, e.g. ["secret-guard"]. */
  skipModules?: string[] | undefined;
  /** Disregard `.muraqibignore` and `muraqib-ignore-secret`. */
  noIgnore?: boolean | undefined;
  /** Check the nested packages of a project with a root `package.json` too (`--workspaces`). */
  workspaces?: boolean | undefined;
  securityUrl?: string | undefined;
  /** Include the scan layer: OSV vulnerabilities, Docker, compatibility, env files. */
  osv?: boolean | undefined;
  docker?: boolean | undefined;
  aiAdvisory?: boolean | undefined;
  /** Legacy switch; same as `failOn: "warning"`. */
  failOnWarning?: boolean | undefined;
  /** Lowest severity that gives a failing verdict (default `error`). The stricter of this and `failOnWarning` applies. */
  failOn?: FailOnLevel | undefined;
  /** Cap the issue list to keep an agent's context small. */
  maxIssues?: number | undefined;
}
