import type { SinkUse } from "./catalog.js";
import type { CallStep } from "./summaries.js";

/** Stable code of the finding: request input reaches SQL text without a check that makes it safe. */
export const SQL_INJECTION_CODE = "SEC_SQL_INJECTION";

/** One place where request input can change a SQL statement. */
export interface SqlInjectionFinding {
  /** 1-based line of the call that runs the SQL. */
  line: number;
  /** Name of that call, such as `query`. */
  sink: string;
  use: SinkUse;
  /** The expression that read the input (`req.query.id`) and its line. */
  source: string;
  sourceLine: number;
  /** Variables the input went through. */
  via: string[];
  /** A function on the way that was not followed. */
  through?: string;
  /** Functions of the file the input was passed through, in order, with the line of each call. */
  chain?: CallStep[];
}

/** The findings of one file. */
export interface SqlInjectionAnalysis {
  findings: SqlInjectionFinding[];
  /** `false` when the file was too complex to analyse to the end. */
  complete: boolean;
}
