// Draws a reproducible random sample of non-info findings from a results folder of run.sh.
// Usage: node validation/sample.mjs <resultsDir> <seed> <n>   -> prints JSON lines.
// Pool = every critical/error/warning finding (info excluded) of every repo, sorted by (repo, guard, code, file, line, message),
// then a Fisher-Yates shuffle driven by mulberry32(seed); the first n are taken.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { Console } from "node:console";

const console = new Console(process.stdout, process.stderr);
const [dir, seedArg, nArg] = process.argv.slice(2);
const mulberry32 = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pool = [];
for (const f of readdirSync(dir).filter((n) => n.endsWith(".json") && !n.endsWith(".meas.json") && n !== "summary.json")) {
  const repo = f.replace(/\.json$/, "");
  const report = JSON.parse(readFileSync(join(dir, f), "utf8"));
  for (const [guard, r] of Object.entries(report.modules ?? {})) {
    for (const i of r.issues ?? []) {
      if (i.severity === "info") continue;
      pool.push({ repo, guard, code: i.code, severity: i.severity, file: i.location?.file ?? "", line: i.location?.line ?? 0, message: i.message });
    }
  }
}
const key = (x) => [x.repo, x.guard, x.code, x.file, String(x.line).padStart(8, "0"), x.message].join("\u0000");
pool.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
const rnd = mulberry32(Number(seedArg));
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [pool[i], pool[j]] = [pool[j], pool[i]];
}
console.error(`pool size: ${pool.length}`);
for (const x of pool.slice(0, Number(nArg))) console.log(JSON.stringify(x));
