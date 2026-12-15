import type { SourceView } from "./source-view.js";

/** Stable codes of the security-pattern findings. Every one is a `warning`: this guard never fails an audit on its own. */
export const SECURITY_PATTERN_CODES = ["SEC_TLS_DISABLED", "SEC_WEAK_SECRET", "SEC_EVAL_INPUT", "SEC_EXEC_INPUT", "SEC_SQL_CONCAT"] as const;

/** One of {@link SECURITY_PATTERN_CODES}. */
export type SecurityPatternCode = (typeof SECURITY_PATTERN_CODES)[number];

/** One insecure pattern found in a file. */
export interface SecurityPatternFinding {
  /** Which rule fired. */
  code: SecurityPatternCode;
  /** 1-based line of the call or property. */
  line: number;
  /** Short, value-free description (never contains a secret, a query or a command). */
  detail: string;
}

/** A rule reads one file's view and returns what it found; the dispatcher handles markers, ordering and duplicates. */
export type SecurityRule = (view: SourceView) => SecurityPatternFinding[];
