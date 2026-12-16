// Compares the findings of two result folders produced by run.sh.
// Only `issues` are compared: timestamps, durations and the memory-guard message differ between runs by design.
// Usage: node validation/compare.mjs <resultsA> <resultsB>   (exit 1 on any difference)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { Console } from "node:console";

const console = new Console(process.stdout);
const [a, b] = process.argv.slice(2);
const issuesOf = (path) => {
  const report = JSON.parse(readFileSync(path, "utf8"));
  return JSON.stringify(Object.entries(report.modules ?? {}).map(([guard, r]) => [guard, r.issues ?? []]));
};
let different = 0;
for (const f of readdirSync(a).filter((n) => n.endsWith(".json") && !n.endsWith(".meas.json") && n !== "summary.json")) {
  const same = issuesOf(join(a, f)) === issuesOf(join(b, f));
  if (!same) different += 1;
  console.log(`${f.replace(/\.json$/, "")}: ${same ? "identical findings" : "DIFFERENT"}`);
}
process.exit(different === 0 ? 0 : 1);
