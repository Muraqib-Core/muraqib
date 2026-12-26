/**
 * @file src/cli/terminal-brand.ts
 * @description The colour pieces of the interactive terminal report: the logo and the severity bar.
 */
import chalk from "chalk";
import { BRAND, TERMINAL_MARK } from "../shared/brand.js";
import type { AuditReport } from "./types.js";

/** Columns of the severity bar. */
const BAR_WIDTH = 40;

const LEVELS = ["critical", "error", "warning", "info"] as const;

/** The logo with the product name beside it, the iris in gold. */
export function brandBanner(): string {
  const beside = [chalk.hex(BRAND.gold).bold("muraqib"), chalk.hex(BRAND.muted)("the watcher for your code")];
  const rows = TERMINAL_MARK.map(([left, iris, right], row) => `  ${chalk.bold(left)}${chalk.hex(BRAND.gold)(iris)}${chalk.bold(right)}   ${beside[row] ?? ""}`);
  return ["", ...rows, ""].join("\n");
}

/**
 * A bar split by severity and its legend; nothing when there are no findings.
 * Every severity that occurs gets at least one column, so one critical among many stays visible.
 *
 * @param summary - Counts of the report
 */
export function severityBar(summary: AuditReport["summary"]): string[] {
  const present = LEVELS.filter((level) => summary[level] > 0);
  const total = present.reduce((sum, level) => sum + summary[level], 0);
  if (total === 0) return [];
  const paint = (level: (typeof LEVELS)[number], text: string): string => chalk.hex(BRAND[level])(text);
  const bar = present.map((level) => paint(level, "\u2588".repeat(Math.max(1, Math.round((summary[level] / total) * BAR_WIDTH))))).join("");
  const legend = present.map((level) => paint(level, `${summary[level]} ${level}`)).join("   ");
  return [bar, legend, ""];
}
