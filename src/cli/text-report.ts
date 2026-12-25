/**
 * @file src/cli/text-report.ts
 * @description The findings part of the default text report: a "Fix first" block, then the rules it does not show, with
 * counts and the first few locations, under a line budget. Each rule is listed once; `--all` lists every finding in full. Only the text report is shortened or merged here; JSON,
 * HTML, CSV, SARIF and Markdown keep every finding.
 */
import { SKIPPED_ISSUE_CODE } from "../core/base-guard.js";
import { SUPPRESSED_SECRET_CODE } from "../core/secret-suppression.js";
import { isNonProductionPath } from "../utils/non-production-path.js";

/** Lines the text report may use before its footer (scanner coverage, severity key, end marker) unless `--all`. */
export const DEFAULT_MAX_LINES = 60;
/** Smallest accepted `--max-lines`: below this not even the summary fits. */
export const MIN_MAX_LINES = 10;
/** Rules listed in the "Fix first" block. */
export const DEFAULT_FIX_FIRST = 5;
/** Locations listed for one rule before `+N more (use --all)`. */
export const LOCATIONS_SHOWN = 3;

const SEVERITY_ICONS: Readonly<Record<string, string>> = { critical: "🔴", error: "🟠", warning: "🟡", info: "🔵" };
/** Most important first; the position is the rank. */
const SEVERITY_ORDER: readonly string[] = ["critical", "error", "warning", "info"];
const CONFIDENCE_ORDER: readonly string[] = ["confirmed", "inferred", "advisory"];
/** Rank of a finding without a confidence: as certain as an inferred one. */
const DEFAULT_CONFIDENCE_RANK = CONFIDENCE_ORDER.indexOf("inferred");
const ACTION_WIDTH = 110;
const CYCLE_NODES_SHOWN = 4;
/** A cycle needs at least two files plus the closing repeat of the first. */
const MIN_CYCLE_CHAIN = 3;
/** Lines kept free below "Fix first" for the heading of the other findings and the closing line. */
const FIX_FIRST_RESERVE = 6;
/** Columns for the message shown after the title of a finding that has no location. */
const PLACELESS_WIDTH = 80;
/** Lines kept free in quiet mode for the closing notice and the summary. */
const QUIET_RESERVE = 2;
const CIRCULAR_CODE = "DEPENDENCY_CIRCULAR";
const CYCLE_SEPARATOR = " \u2192 ";

/** What the text report needs to know about one finding. */
export interface TextFinding {
  readonly module: string;
  readonly severity: string;
  readonly code: string | undefined;
  readonly title: string;
  readonly message: string;
  readonly recommendation: string | undefined;
  readonly file: string | undefined;
  readonly line: number | undefined;
  readonly confidence: string | undefined;
  /** For a circular dependency: the files of the cycle, in canonical order. */
  readonly cycle: readonly string[] | undefined;
}

/** Findings of the report after merging duplicates, and how many were merged away. */
export interface CollectedFindings {
  readonly findings: readonly TextFinding[];
  readonly merged: number;
}

/** All findings of one rule (same code, or same title when there is no code). */
export interface RuleGroup {
  readonly key: string;
  readonly findings: readonly TextFinding[];
  /** The finding to show first: worst severity, then best confidence, then production code. */
  readonly top: TextFinding;
}

/** Options that shape the findings part of the text report. */
export interface FindingsOptions {
  readonly all: boolean;
  readonly quiet: boolean;
  /** Lines available for the whole report before its footer. */
  readonly maxLines: number;
  readonly fixFirst: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Files of a cycle in a canonical order (rotated to start at the smallest file), or undefined for a message that is not one. */
export function canonicalCycle(message: string): string[] | undefined {
  const marker = message.indexOf(":");
  const chain = (marker === -1 ? message : message.slice(marker + 1)).split(CYCLE_SEPARATOR).map((part) => part.trim());
  if (chain.length < MIN_CYCLE_CHAIN || chain.some((part) => part === "")) return undefined;
  if (chain[0] === chain[chain.length - 1]) chain.pop();
  let start = 0;
  chain.forEach((node, index) => {
    if (node < (chain[start] ?? node)) start = index;
  });
  return [...chain.slice(start), ...chain.slice(0, start)];
}

function toFinding(module: string, raw: Record<string, unknown>): TextFinding | undefined {
  const severity = str(raw["severity"]);
  const title = str(raw["title"]);
  const message = typeof raw["message"] === "string" ? raw["message"] : undefined;
  if (severity === undefined || title === undefined || message === undefined) return undefined;
  const location = isRecord(raw["location"]) ? raw["location"] : {};
  const code = str(raw["code"]);
  const line = location["line"];
  return {
    module,
    severity,
    code,
    title,
    message,
    recommendation: str(raw["recommendation"]),
    file: str(location["file"]),
    line: typeof line === "number" ? line : undefined,
    confidence: str(raw["confidence"]),
    cycle: code === CIRCULAR_CODE ? canonicalCycle(message) : undefined,
  };
}

/** The identity of a cause: one finding per cycle, and one per rule and place across guards. */
function causeKey(finding: TextFinding): string | undefined {
  if (finding.cycle !== undefined) return `cycle|${finding.cycle.join(CYCLE_SEPARATOR)}`;
  if (finding.file === undefined || finding.code === undefined) return undefined;
  return `${finding.code}|${finding.severity}|${finding.file}|${finding.line ?? ""}`;
}

/**
 * Reads the findings of every module of a report, skipping the "check skipped" notes (module status lines show those)
 * and merging the same cause reported twice: a cycle seen from each of its files, or one rule at one place reported by
 * two guards. The first one is kept.
 */
export function collectFindings(modules: Readonly<Record<string, unknown>>): CollectedFindings {
  const candidates = Object.entries(modules).flatMap(([module, data]) => {
    const issues = isRecord(data) ? data["issues"] : undefined;
    if (!Array.isArray(issues)) return [];
    return issues.flatMap((raw: unknown) => {
      if (!isRecord(raw) || raw["code"] === SKIPPED_ISSUE_CODE) return [];
      const finding = toFinding(module, raw);
      return finding === undefined ? [] : [finding];
    });
  });
  const owners = new Map<string, string>();
  const findings = candidates.filter((finding) => {
    const key = causeKey(finding);
    if (key === undefined) return true;
    const owner = owners.get(key);
    if (owner === undefined) {
      owners.set(key, finding.module);
      return true;
    }
    // A cycle repeats inside its own guard; any other cause only counts as a duplicate when another guard reported it.
    return finding.cycle === undefined && owner === finding.module;
  });
  return { findings, merged: candidates.length - findings.length };
}

/** Position of `value` in `order`, or `fallback` when it is missing or unknown. */
function rankIn(order: readonly string[], value: string | undefined, fallback: number): number {
  const index = value === undefined ? -1 : order.indexOf(value);
  return index === -1 ? fallback : index;
}

function rankOf(finding: TextFinding): readonly number[] {
  return [
    rankIn(SEVERITY_ORDER, finding.severity, SEVERITY_ORDER.length),
    rankIn(CONFIDENCE_ORDER, finding.confidence, DEFAULT_CONFIDENCE_RANK),
    finding.file !== undefined && isNonProductionPath(finding.file) ? 1 : 0,
  ];
}

function compareRank(a: readonly number[], b: readonly number[]): number {
  return a.map((value, index) => value - (b[index] ?? 0)).find((diff) => diff !== 0) ?? 0;
}

function compareFindings(a: TextFinding, b: TextFinding): number {
  return (
    compareRank(rankOf(a), rankOf(b)) ||
    (a.file ?? "").localeCompare(b.file ?? "") ||
    (a.line ?? 0) - (b.line ?? 0) ||
    a.message.localeCompare(b.message)
  );
}

/** Groups findings by rule; groups are ordered by their worst finding, then by size. Findings inside a group are ordered the same way. */
export function groupByRule(findings: readonly TextFinding[]): RuleGroup[] {
  const byKey = findings.reduce((map, finding) => {
    const key = `${finding.code ?? finding.title}|${finding.severity}`;
    // Pushed, not copied: a rule with tens of thousands of findings would make copying quadratic.
    const members = map.get(key);
    if (members === undefined) return map.set(key, [finding]);
    members.push(finding);
    return map;
  }, new Map<string, TextFinding[]>());
  const groups = [...byKey].flatMap(([key, members]) => {
    const sorted = [...members].sort(compareFindings);
    const [top] = sorted;
    return top === undefined ? [] : [{ key, findings: sorted, top }];
  });
  return groups.sort((a, b) => compareRank(rankOf(a.top), rankOf(b.top)) || b.findings.length - a.findings.length || a.key.localeCompare(b.key));
}

/** One line of at most `width` characters. */
function oneLine(text: string, width: number): string {
  // Any run of whitespace (spaces, tabs, line breaks) becomes one space: "a \n b" -> "a b"; "a b" stays.
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > width ? `${flat.slice(0, width - 3)}...` : flat;
}

/** Where a finding is: `file:line`, `file`, or the cycle for a circular dependency. */
function placeOf(finding: TextFinding): string | undefined {
  if (finding.cycle !== undefined) {
    const shown = finding.cycle.slice(0, CYCLE_NODES_SHOWN).join(CYCLE_SEPARATOR);
    const more = finding.cycle.length - CYCLE_NODES_SHOWN;
    return `${shown}${more > 0 ? ` ... +${more} files` : ""}${CYCLE_SEPARATOR}${finding.cycle[0] ?? ""}`;
  }
  if (finding.file === undefined) return undefined;
  return finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`;
}

/** `file:line` after a title, unless the title already names the file and there is no line. */
function whereSuffix(finding: TextFinding): string {
  const { file, line } = finding;
  if (finding.cycle !== undefined) return ` (${placeOf(finding) ?? ""})`;
  if (file === undefined) return "";
  if (line === undefined && finding.title.includes(file)) return "";
  return ` (${file}${line === undefined ? "" : `:${line}`})`;
}

function actionOf(finding: TextFinding): string {
  return oneLine(finding.recommendation ?? finding.message, ACTION_WIDTH);
}

function icon(severity: string): string {
  return SEVERITY_ICONS[severity] ?? "•";
}

/** The part of a title before its first colon: "Configuration Issue: package.json" -> "Configuration Issue". */
function titleHead(title: string): string {
  const colon = title.indexOf(":");
  return colon === -1 ? title : title.slice(0, colon);
}

/** The label of a rule: the title its findings share, else the head of their titles, else the rule code. */
function labelOf(group: RuleGroup): string {
  const first = group.findings[0];
  if (group.findings.every((finding) => finding.title === first?.title)) return group.top.title;
  const head = titleHead(group.top.title);
  if (head !== group.top.title && group.findings.every((finding) => titleHead(finding.title) === head)) return head;
  return group.top.code ?? group.top.title;
}

/** The message of a finding that has no location, so that a generic title still says what is wrong. */
function placelessMessage(finding: TextFinding): string {
  return placeOf(finding) === undefined ? `: ${oneLine(finding.message, PLACELESS_WIDTH)}` : "";
}

/** The other locations of a rule under its "Fix first" entry: a few of them and how many are left. */
function otherPlaces(group: RuleGroup): string[] {
  const first = placeOf(group.top);
  const places = [...new Set(group.findings.flatMap((finding) => placeOf(finding) ?? []))].filter((place) => place !== first);
  const shown = places.slice(0, LOCATIONS_SHOWN - 1);
  if (shown.length === 0) return [];
  const rest = group.findings.length - 1 - shown.length;
  return [`     also: ${shown.join(", ")}${rest > 0 ? `  +${rest} more (use --all)` : ""}`];
}

/** One numbered "Fix first" entry: title, place and action; `compact` adds what the rules list would otherwise repeat. */
function fixEntry(group: RuleGroup, index: number, compact: boolean): string[] {
  const { top } = group;
  const more = group.findings.length - 1;
  const place = placeOf(top);
  const repeatsTitle = compact && top.line === undefined && top.file !== undefined && top.title.includes(top.file);
  const where = place === undefined || repeatsTitle ? "" : ` - ${place}`;
  const said = compact && top.recommendation !== undefined ? placelessMessage(top) : "";
  return [
    `  ${index + 1}. ${icon(top.severity)} [${top.severity}] ${top.title}${where}${said}${more > 0 ? ` (+${more} like it)` : ""}`,
    `     → ${actionOf(top)}`,
    ...(compact ? otherPlaces(group) : []),
  ];
}

/** The rules "Fix first" may show: everything above info. */
function actionable(groups: readonly RuleGroup[]): RuleGroup[] {
  return groups.filter((group) => group.top.severity !== "info");
}

/** A "Fix first" block around its entries, or nothing without entries. */
function fixBlock(entries: readonly (readonly string[])[]): string[] {
  return entries.length === 0 ? [] : ["🔧 Fix first", "──────────────────────────────", ...entries.flat(), ""];
}

/** The "Fix first" block: the top rules by severity, confidence and production impact, each with its place and an action. */
export function renderFixFirst(groups: readonly RuleGroup[], limit: number): string[] {
  return fixBlock(actionable(groups).slice(0, Math.max(0, limit)).map((group, index) => fixEntry(group, index, false)));
}

/** One finding in full, as `--all` lists it. */
function detailLines(finding: TextFinding, indent: string): string[] {
  const lines = [`${indent}${icon(finding.severity)} [${finding.severity}] ${finding.title}${whereSuffix(finding)}`, `${indent}   ${finding.message}`];
  if (finding.recommendation !== undefined) lines.push(`${indent}   → ${finding.recommendation}`);
  return lines;
}

/** One rule of the grouped section: compact by default, every finding in full with `--all`. */
export function renderRule(group: RuleGroup, all: boolean): string[] {
  const count = group.findings.length;
  const { top } = group;
  if (all) {
    if (count === 1) return detailLines(top, "  ");
    return [`  ${icon(top.severity)} ${labelOf(group)} x${count}`, ...group.findings.flatMap((finding) => detailLines(finding, "    "))];
  }
  if (count === 1) return [`  ${icon(top.severity)} [${top.severity}] ${top.title}${whereSuffix(top)}${placelessMessage(top)}`];
  if (top.severity === "info") return [`  ${icon(top.severity)} [info] ${labelOf(group)} x${count} (--all lists them)`];
  const places = [...new Set(group.findings.flatMap((finding) => placeOf(finding) ?? []))];
  const shown = places.slice(0, LOCATIONS_SHOWN);
  const lines = [`  ${icon(top.severity)} [${top.severity}] ${labelOf(group)} x${count}`];
  if (shown.length > 0) {
    const rest = count - shown.length;
    lines.push(`     ${shown.join(", ")}${rest > 0 ? `  +${rest} more (use --all)` : ""}`);
  }
  return lines;
}

/** Suppressed secrets named on one line of their block. */
const SUPPRESSED_PER_LINE = 3;

/** Every suppressed secret finding, by location: listed in every mode, outside the line budget, so none goes unnoticed. */
function suppressedBlock(findings: readonly TextFinding[]): string[] {
  const places = findings.filter((finding) => finding.code === SUPPRESSED_SECRET_CODE).map((finding) => placeOf(finding) ?? finding.message);
  if (places.length === 0) return [];
  const rows = Array.from({ length: Math.ceil(places.length / SUPPRESSED_PER_LINE) }, (_, row) =>
    `     ${places.slice(row * SUPPRESSED_PER_LINE, (row + 1) * SUPPRESSED_PER_LINE).join(", ")}`
  );
  return [`  ${icon("info")} [info] Suppressed secret findings x${places.length} (--no-ignore reports them)`, ...rows];
}

/** Counts of findings by severity, as "1 critical, 3 error". */
function severityCounts(findings: readonly TextFinding[]): string {
  const parts = SEVERITY_ORDER.flatMap((severity) => {
    const count = findings.filter((finding) => finding.severity === severity).length;
    return count > 0 ? [`${count} ${severity}`] : [];
  });
  return parts.join(", ");
}

/**
 * The findings part of the text report. By default: "Fix first", then the rules it does not show, trimmed so that the
 * whole report stays within `maxLines` before its footer. What is cut is counted in one closing line, never dropped
 * silently. With `all`: "Fix first", then every finding of every rule in full.
 *
 * @param findings - Merged findings of the report
 * @param options - Limits and mode
 * @param used - Lines the report already uses above this part
 */
export function renderFindings(findings: readonly TextFinding[], options: FindingsOptions, used: number): string[] {
  if (findings.length === 0) return [];
  const suppressed = suppressedBlock(findings);
  const groups = groupByRule(findings.filter((finding) => finding.code !== SUPPRESSED_SECRET_CODE));
  if (options.all) {
    return [...renderFixFirst(groups, options.fixFirst), "🔍 Findings by rule", "──────────────────────────────", ...groups.flatMap((group) => renderRule(group, true)), ...suppressed];
  }
  const maxLines = options.maxLines - suppressed.length;
  const room = maxLines - used;
  // "Fix first" shrinks before the rules do, but never below what a very small budget can hold.
  const fixRoom = room - FIX_FIRST_RESERVE;
  const entries: string[][] = [];
  let fixLines = 0;
  for (const group of actionable(groups).slice(0, Math.max(0, options.fixFirst))) {
    const entry = fixEntry(group, entries.length, true);
    if (fixLines + entry.length > fixRoom) break;
    entries.push(entry);
    fixLines += entry.length;
  }
  const lines = fixBlock(entries);
  const remaining = groups.filter((group) => !actionable(groups).slice(0, entries.length).includes(group));
  const heading = [entries.length === 0 ? "🔍 Findings by rule" : "🔍 Other findings", "──────────────────────────────"];
  const body: string[] = [...heading];
  const firstHidden = remaining.findIndex((group, index) => {
    const block = renderRule(group, false);
    const reserve = index === remaining.length - 1 ? 0 : 1;
    if (used + lines.length + body.length + block.length + reserve > maxLines) return true;
    body.push(...block);
    return false;
  });
  const hidden = firstHidden === -1 ? [] : remaining.slice(firstHidden);
  lines.push(...(body.length === heading.length ? [] : body));
  if (hidden.length > 0) {
    const rest = hidden.flatMap((group) => group.findings);
    lines.push(`  +${hidden.length} more rule(s), ${rest.length} finding(s) (${severityCounts(rest)}); --all lists everything, --max-lines <n> raises the limit`);
  }
  return [...lines, ...suppressed];
}

/** `--quiet`: only critical and error findings, grouped by rule, then one summary line. */
export function renderQuiet(findings: readonly TextFinding[], summary: string, options: FindingsOptions): string[] {
  const serious = findings.filter((finding) => finding.severity === "critical" || finding.severity === "error");
  const blocks = groupByRule(serious).map((group) => renderRule(group, options.all));
  const lines: string[] = [];
  const hidden = blocks.filter((block) => {
    if (!options.all && lines.length + block.length + QUIET_RESERVE > options.maxLines) return true;
    lines.push(...block);
    return false;
  }).length;
  if (hidden > 0) lines.push(`  +${hidden} more rule(s) not listed; --all lists everything`);
  lines.push(...suppressedBlock(findings), summary);
  return lines;
}
