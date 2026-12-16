// Reads <outDir>/<repo>.json (audit output) and <repo>.meas.json (measure.py output)
// plus <repo>.files (source file count) and prints a Markdown table + writes summary.json.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { Console } from "node:console";

const console = new Console(process.stdout);

const outDir = process.argv[2];
const names = readFileSync(process.argv[3], "utf8").split("\n").filter(Boolean);
const rows = [];
const byGuard = {};
for (const name of names) {
  const meas = JSON.parse(readFileSync(join(outDir, `${name}.meas.json`), "utf8"));
  const files = Number(readFileSync(join(outDir, `${name}.files`), "utf8").trim());
  const row = { repo: name, source_files: files, ...meas, critical: 0, error: 0, warning: 0, info: 0, total: 0, guards: {} };
  const jsonPath = join(outDir, `${name}.json`);
  if (existsSync(jsonPath)) {
    try {
      const report = JSON.parse(readFileSync(jsonPath, "utf8"));
      for (const [guard, result] of Object.entries(report.modules ?? {})) {
        for (const issue of result.issues ?? []) {
          row[issue.severity] = (row[issue.severity] ?? 0) + 1;
          row.total += 1;
          row.guards[guard] = (row.guards[guard] ?? 0) + 1;
          byGuard[guard] = (byGuard[guard] ?? 0) + 1;
        }
      }
    } catch {
      row.parse_error = true;
    }
  } else {
    row.parse_error = true;
  }
  rows.push(row);
}
writeFileSync(join(outDir, "summary.json"), JSON.stringify({ rows, byGuard }, null, 2) + "\n");

const head = "| repo | source files | time (s) | peak RSS (MiB) | exit | critical | error | warning | info | total |";
console.log(head);
console.log(head.replace(/[^|]/g, "-"));
for (const r of rows) {
  const flag = r.parse_error ? " (no valid JSON)" : "";
  console.log(`| ${r.repo}${flag} | ${r.source_files} | ${r.wall_s} | ${r.peak_rss_mib} | ${r.exit_code} | ${r.critical} | ${r.error} | ${r.warning} | ${r.info} | ${r.total} |`);
}
console.log("");
console.log("Findings by guard (all repos): " + Object.entries(byGuard).sort((a, b) => b[1] - a[1]).map(([g, n]) => `${g}=${n}`).join(", "));
