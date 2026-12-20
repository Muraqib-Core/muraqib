// Precision per rule, from the hand-labelled findings in triage.csv.
//
//   node validation/precision.mjs                       print the table (labels of triage-current.csv)
//   node validation/precision.mjs --json                print it as JSON
//   node validation/precision.mjs --check               fail (exit 1) if a rule in precision-baseline.json got worse
//   node validation/precision.mjs --results <dir> --check   judge a fresh run of validation/run.sh: every finding is joined to its
//                                                       label; a finding with no label is reported and fails the check
//   node validation/precision.mjs --csv a.csv --baseline b.json    other inputs (used by the tests)
//
// Definitions (single labeler, see docs/validation.md):
//   precision = TRUE POSITIVE / (TRUE POSITIVE + FALSE POSITIVE)       UNCLEAR rows are in neither part
//   false-positive share = FALSE POSITIVE / n                           n counts every row of the rule
// A rule's numbers describe the labelled sample only. They are not a measure of the rule on all projects, and a rule
// with few rows says almost nothing (the table prints n so that this stays visible).
//
// precision-baseline.json lists the rules that are guarded: for each, the largest number of FALSE POSITIVE rows and the
// smallest number of TRUE POSITIVE rows that the labelled rows may hold. --check fails when a rule has more false positives or
// fewer true positives than that (a rule with no rows counts as 0 and 0). It never fails because a rule got better; lower the
// baseline then.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Console } from "node:console";

const console = new Console(process.stdout, process.stderr);
const HERE = dirname(fileURLToPath(import.meta.url));
const LABELS = ["TRUE POSITIVE", "FALSE POSITIVE", "UNCLEAR"];

/** Minimal RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Rows of triage.csv as objects keyed by the header names. Throws on an unknown label. */
export function readTriage(text) {
  const [header, ...rows] = parseCsv(text);
  if (header === undefined) return [];
  return rows.map((cells, index) => {
    const row = Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""]));
    if (!LABELS.includes(row.label)) throw new Error(`triage row ${index + 2}: unknown label "${row.label}"`);
    return row;
  });
}

/** Counts per rule code: { n, tp, fp, unclear, precision (or null), fpShare }. */
export function precisionByRule(rows) {
  const rules = {};
  for (const row of rows) {
    const rule = (rules[row["rule code"]] ??= { guard: row.guard, n: 0, tp: 0, fp: 0, unclear: 0 });
    rule.n += 1;
    if (row.label === "TRUE POSITIVE") rule.tp += 1;
    else if (row.label === "FALSE POSITIVE") rule.fp += 1;
    else rule.unclear += 1;
  }
  for (const rule of Object.values(rules)) {
    rule.precision = rule.tp + rule.fp === 0 ? null : rule.tp / (rule.tp + rule.fp);
    rule.fpShare = rule.n === 0 ? 0 : rule.fp / rule.n;
  }
  return rules;
}

/** Problems of `rules` against a baseline `{ rules: { CODE: { maxFalsePositive, minTruePositive } } }`; an empty list means it holds. */
export function checkBaseline(rules, baseline) {
  const problems = [];
  for (const [code, limit] of Object.entries(baseline.rules ?? {})) {
    // A rule with no rows has no false positives and no true positives: it only fails a `minTruePositive`.
    const now = rules[code] ?? { fp: 0, tp: 0 };
    if (limit.maxFalsePositive !== undefined && now.fp > limit.maxFalsePositive) problems.push(`${code}: ${now.fp} false positives, baseline allows ${limit.maxFalsePositive}`);
    if (limit.minTruePositive !== undefined && now.tp < limit.minTruePositive) problems.push(`${code}: ${now.tp} true positives, baseline requires at least ${limit.minTruePositive}`);
  }
  return problems;
}

/**
 * Joins the non-info findings of a results folder of run.sh to labelled rows by (repo, rule code, file, line). Rows are used
 * once each, so several findings of one rule in one file (cycles report line 0) need several rows.
 * Returns the rows that match a finding (the labelled findings of this run) and the findings that no row covers.
 */
export function joinRun(resultsDir, rows) {
  const pool = rows.map((row) => ({ row, used: false }));
  const matched = [];
  const unlabelled = [];
  for (const name of readdirSync(resultsDir).filter((n) => n.endsWith(".json") && !n.endsWith(".meas.json") && n !== "summary.json").sort()) {
    const repo = name.replace(/\.json$/, "");
    const report = JSON.parse(readFileSync(join(resultsDir, name), "utf8"));
    for (const [guard, result] of Object.entries(report.modules ?? {})) {
      for (const issue of result.issues ?? []) {
        if (issue.severity === "info") continue;
        const file = issue.location?.file ?? "";
        const line = String(issue.location?.line ?? 0);
        const hit = pool.find((entry) => !entry.used && entry.row.repo === repo && entry.row["rule code"] === issue.code && entry.row.file === file && entry.row.line === line);
        if (hit === undefined) unlabelled.push({ repo, guard, code: issue.code, severity: issue.severity, file, line });
        else {
          hit.used = true;
          matched.push(hit.row);
        }
      }
    }
  }
  return { matched, unlabelled };
}

const pct = (value) => (value === null ? "n/a" : `${(value * 100).toFixed(0)}%`);

export function formatTable(rules) {
  const entries = Object.entries(rules).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
  const lines = ["| Rule | Guard | n | True | False | Unclear | Precision (TP / (TP+FP)) |", "|---|---|---|---|---|---|---|"];
  for (const [code, r] of entries) lines.push(`| \`${code}\` | ${r.guard} | ${r.n} | ${r.tp} | ${r.fp} | ${r.unclear} | ${pct(r.precision)} (${r.tp} of ${r.tp + r.fp}) |`);
  const total = entries.reduce((sum, [, r]) => ({ n: sum.n + r.n, tp: sum.tp + r.tp, fp: sum.fp + r.fp, unclear: sum.unclear + r.unclear }), { n: 0, tp: 0, fp: 0, unclear: 0 });
  lines.push(`| **all rows** | | ${total.n} | ${total.tp} | ${total.fp} | ${total.unclear} | not a general figure: the rows are a sample dominated by a few rules |`);
  return lines.join("\n");
}

function option(args, name, fallback) {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
}

export function main(args) {
  let rows = readTriage(readFileSync(option(args, "--csv", join(HERE, "triage-current.csv")), "utf8"));
  let unlabelled = [];
  const resultsDir = option(args, "--results", undefined);
  if (resultsDir !== undefined) {
    if (!existsSync(resultsDir)) throw new Error(`results folder not found: ${resultsDir}`);
    ({ matched: rows, unlabelled } = joinRun(resultsDir, rows));
  }
  const rules = precisionByRule(rows);
  if (args.includes("--json")) console.log(JSON.stringify(rules, null, 2));
  else console.log(formatTable(rules));
  if (!args.includes("--check")) return 0;
  const baseline = JSON.parse(readFileSync(option(args, "--baseline", join(HERE, "precision-baseline.json")), "utf8"));
  const problems = checkBaseline(rules, baseline);
  for (const finding of unlabelled) problems.push(`${finding.code}: ${finding.repo} ${finding.file}:${finding.line} (${finding.severity}) has no label in triage-current.csv; label it and update the baseline`);
  for (const problem of problems) console.error(`precision regression: ${problem}`);
  if (problems.length === 0) console.error(`precision baseline holds (${Object.keys(baseline.rules ?? {}).length} rules guarded)`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
