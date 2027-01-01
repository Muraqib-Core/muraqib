import type { FailOnLevel } from "../core/audit-exit-code.js";
import type { BaselinedSummary } from "../orchestrator/baseline.js";
import type { NotAnalysedSummary } from "../orchestrator/not-analysed.js";
import type { UncheckedPackages } from "../orchestrator/project-packages.js";
import type { SkippedSummary } from "../utils/skipped-files.js";

/**
 * CLI Types and Interfaces
 */

export type OutputFormat = "json" | "text" | "html" | "csv" | "md" | "sarif";

export interface CliOptions {
  projectRoot: string;
  format: OutputFormat;
  output?: string | undefined;
  verbose: boolean;
  modules?: string[];
  /** Modules to leave out (`--skip-modules`), matched like `modules`. */
  skipModules?: string[];
  /** `--no-ignore`: disregard `.muraqibignore` and `muraqib-ignore-secret`. */
  noIgnore?: boolean;
  /** `--workspaces`: check the nested packages of a project with a root `package.json` too. */
  workspaces?: boolean;
  /** Legacy `--fail-on-warning`; same as `failOn: "warning"`. */
  failOnWarning: boolean;
  /** `--fail-on`: lowest severity that makes the run exit 1 (default `error`). */
  failOn?: FailOnLevel | undefined;
  /** `--baseline <file>`: hide the findings this file already accepts. Relative paths are resolved against the project root. */
  baseline?: string | undefined;
  /** `--update-baseline`: write the current findings to the baseline file (`.muraqib-baseline.json` unless `--baseline` names one). */
  updateBaseline?: boolean | undefined;
  /** `--prune`: with `--baseline`, drop the accepted findings that no longer occur from the file; never adds a finding. */
  pruneBaseline?: boolean | undefined;
}

export interface AuditReport {
  timestamp: number;
  projectRoot: string;
  summary: {
    total: number;
    critical: number;
    error: number;
    warning: number;
    info: number;
  };
  modules: Record<string, unknown>;
  /** Present only when `.muraqibignore` hid something from this report. */
  ignored?: { issues: number; files: number };
  /** Present whenever a baseline option was used: what it hid, what no longer occurs, and whether the file was written or pruned. */
  baselined?: BaselinedSummary;
  /** Present only when some source files could not be analysed: how many, and why. */
  skipped?: SkippedSummary;
  /** Present only when a module did not analyse some project source files (a `.js` file for `async-guard`). Information, never an issue. */
  notAnalysed?: NotAnalysedSummary;
  /** The apps of a project without a root `package.json`, relative to the root; absent for a single app. Information, never an issue. */
  apps?: string[];
  /** Present only when nested packages exist whose `package.json` and `tsconfig.json` were not checked. Information, never an issue. */
  uncheckedPackages?: UncheckedPackages;
  /** Effective policy outcome; 3 means a scanner failed. */
  exitCode?: 0 | 1 | 3;
}
