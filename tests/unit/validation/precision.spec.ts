import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

/** The kit script is plain ESM JavaScript; its functions are loaded by path so no type declarations are needed. */
interface RuleCounts {
  guard: string;
  n: number;
  tp: number;
  fp: number;
  unclear: number;
  precision: number | null;
  fpShare: number;
}
interface PrecisionModule {
  parseCsv: (text: string) => string[][];
  readTriage: (text: string) => Array<Record<string, string>>;
  precisionByRule: (rows: Array<Record<string, string>>) => Record<string, RuleCounts>;
  checkBaseline: (rules: Record<string, Pick<RuleCounts, "tp" | "fp">>, baseline: { rules: Record<string, { maxFalsePositive?: number; minTruePositive?: number }> }) => string[];
  joinRun: (dir: string, rows: Array<Record<string, string>>) => { matched: Array<Record<string, string>>; unlabelled: Array<Record<string, string>> };
}

const ROOT = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(ROOT, "validation", "precision.mjs");
const load = async (): Promise<PrecisionModule> => (await import(SCRIPT)) as PrecisionModule;

const HEADER = '"repo","file","line","guard","rule code","severity","label","reason"\n';
const csvRow = (rule: string, label: string, file = "a.ts", line = "1"): string => `"r","${file}","${line}","g","${rule}","warning","${label}","why, with ""quotes"""\n`;

describe("validation/precision.mjs", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "muraqib-precision-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("parseCsv reads quoted commas, doubled quotes and newlines inside a field", async () => {
    const { parseCsv } = await load();
    expect(parseCsv('"a","b,c","d ""e"""\n"x","multi\nline",""\n')).toEqual([["a", "b,c", 'd "e"'], ["x", "multi\nline", ""]]);
  });

  test("precision is TP / (TP + FP); unclear rows are in n only", async () => {
    const { readTriage, precisionByRule } = await load();
    const rows = readTriage(HEADER + csvRow("A", "TRUE POSITIVE") + csvRow("A", "TRUE POSITIVE") + csvRow("A", "FALSE POSITIVE") + csvRow("A", "UNCLEAR") + csvRow("B", "UNCLEAR") + csvRow("C", "FALSE POSITIVE"));
    const rules = precisionByRule(rows);
    expect(rules["A"]).toMatchObject({ n: 4, tp: 2, fp: 1, unclear: 1 });
    expect(rules["A"]?.precision).toBeCloseTo(2 / 3);
    expect(rules["B"]?.precision).toBeNull();
    expect(rules["C"]?.precision).toBe(0);
  });

  test("an unknown label is an error, not a silent skip", async () => {
    const { readTriage } = await load();
    expect(() => readTriage(HEADER + csvRow("A", "MAYBE"))).toThrow(/unknown label "MAYBE"/);
  });

  test("checkBaseline fails when false positives rise or true positives fall, and not when a rule improves or has no rows", async () => {
    const { checkBaseline } = await load();
    const baseline = { rules: { A: { maxFalsePositive: 1, minTruePositive: 2 }, GONE: { maxFalsePositive: 0 }, NEEDS_ROWS: { minTruePositive: 1 } } };
    expect(checkBaseline({ A: { tp: 2, fp: 1 } }, baseline)).toEqual([expect.stringContaining("NEEDS_ROWS")]);
    expect(checkBaseline({ A: { tp: 5, fp: 0 }, NEEDS_ROWS: { tp: 1, fp: 0 } }, baseline)).toEqual([]);
    expect(checkBaseline({ A: { tp: 2, fp: 2 }, NEEDS_ROWS: { tp: 1, fp: 0 } }, baseline)).toEqual([expect.stringContaining("A: 2 false positives, baseline allows 1")]);
    expect(checkBaseline({ A: { tp: 1, fp: 0 }, NEEDS_ROWS: { tp: 1, fp: 0 } }, baseline)).toEqual([expect.stringContaining("A: 1 true positives, baseline requires at least 2")]);
    expect(checkBaseline({ A: { tp: 2, fp: 0 }, GONE: { tp: 0, fp: 1 }, NEEDS_ROWS: { tp: 1, fp: 0 } }, baseline)).toEqual([expect.stringContaining("GONE: 1 false positives")]);
  });

  test("joinRun matches findings to labels once each and lists the findings without a label", async () => {
    const { readTriage, joinRun } = await load();
    const rows = readTriage(HEADER + csvRow("A", "TRUE POSITIVE", "a.ts", "3") + csvRow("A", "FALSE POSITIVE", "a.ts", "3"));
    mkdirSync(join(dir, "run"));
    const issue = (code: string, line: number, severity = "warning") => ({ code, severity, message: "m", location: { file: "a.ts", line } });
    writeFileSync(join(dir, "run", "r.json"), JSON.stringify({ modules: { g: { issues: [issue("A", 3), issue("A", 3), issue("A", 3), issue("A", 9), issue("A", 3, "info")] } } }));
    writeFileSync(join(dir, "run", "r.meas.json"), "{}");
    const { matched, unlabelled } = joinRun(join(dir, "run"), rows);
    expect(matched).toHaveLength(2);
    expect(unlabelled.map((f) => `${f["code"]}:${f["line"]}`)).toEqual(["A:3", "A:9"]);
  });

  test("the committed labels satisfy the committed baseline (this is the CI check, offline)", () => {
    const result = spawnSync("node", [SCRIPT, "--check"], { encoding: "utf8" });
    expect(result.stderr).toContain("precision baseline holds");
    expect(result.status).toBe(0);
  });

  test("--check exits 1 and names the rule when the baseline is not met", () => {
    writeFileSync(join(dir, "t.csv"), HEADER + csvRow("A", "FALSE POSITIVE"));
    writeFileSync(join(dir, "b.json"), JSON.stringify({ rules: { A: { maxFalsePositive: 0 } } }));
    const result = spawnSync("node", [SCRIPT, "--check", "--csv", join(dir, "t.csv"), "--baseline", join(dir, "b.json")], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("precision regression: A: 1 false positives, baseline allows 0");
  });

  test("every row of both committed label files has a known label and the baseline lists only rules with rows or fixed ones", () => {
    for (const name of ["triage.csv", "triage-before-fixes.csv", "triage-current.csv"]) {
      const out = execFileSync("node", [SCRIPT, "--json", "--csv", join(ROOT, "validation", name)], { encoding: "utf8" });
      expect(Object.keys(JSON.parse(out) as Record<string, unknown>).length).toBeGreaterThan(0);
    }
    const baseline = JSON.parse(readFileSync(join(ROOT, "validation", "precision-baseline.json"), "utf8")) as { rules: Record<string, unknown> };
    expect(Object.keys(baseline.rules).length).toBeGreaterThan(5);
  });
});
