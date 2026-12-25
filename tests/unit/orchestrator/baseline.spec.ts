import { afterEach, beforeEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  DEFAULT_BASELINE_FILE,
  applyBaseline,
  buildBaseline,
  fingerprintIssue,
  readBaseline,
  resolveBaselinePath,
  writeBaseline,
} from "../../../src/orchestrator/baseline.js";
import type { AuditIssue, AuditResult } from "../../../src/core/types.js";

const ROOT = path.resolve("/project");

const issue = (overrides: Partial<AuditIssue> = {}): AuditIssue => ({
  code: "HARDCODED_SECRET",
  severity: "error",
  title: "t",
  message: "Secret in code",
  tags: [],
  location: { file: "src/db.ts", line: 42 },
  ...overrides,
});

const result = (issues: AuditIssue[], module = "secret-guard", extra: Partial<AuditResult> = {}): AuditResult => ({
  status: "issues",
  module,
  issues,
  message: "",
  timestamp: 0,
  duration: 0,
  ...extra,
});

const scanIssue = (level: string, overrides: Partial<AuditIssue> = {}): AuditIssue =>
  ({ code: "OSV_VULN", severity: "error", level, title: "t", message: "lodash is vulnerable", tags: [], location: { file: "package.json" }, ...overrides }) as AuditIssue;

const scanResult = (issues: AuditIssue[], mode: "build" | "prod" = "build", exitCode = 1): AuditResult =>
  result(issues, "scan", { status: "issues", scan: { mode, exitCode, hasBlockingIssues: exitCode === 1, scannerCoverage: [] } as never });

describe("fingerprintIssue", () => {
  test("does not depend on the line number", () => {
    const a = fingerprintIssue(ROOT, "secret-guard", issue({ location: { file: "src/db.ts", line: 42 } }));
    const b = fingerprintIssue(ROOT, "secret-guard", issue({ location: { file: "src/db.ts", line: 45 } }));
    expect(a).toBe(b);
  });

  test("ignores a line number written inside the message", () => {
    const a = fingerprintIssue(ROOT, "m", issue({ message: "Deprecated tag at line 4" }));
    const b = fingerprintIssue(ROOT, "m", issue({ message: "Deprecated tag at line 90" }));
    const c = fingerprintIssue(ROOT, "m", issue({ message: "Found src/db.ts:12:3 problem" }));
    const d = fingerprintIssue(ROOT, "m", issue({ message: "Found src/db.ts:99:1 problem" }));
    expect(a).toBe(b);
    expect(c).toBe(d);
  });

  test("changes with the module, code, file and message", () => {
    const base = fingerprintIssue(ROOT, "m", issue());
    expect(fingerprintIssue(ROOT, "other", issue())).not.toBe(base);
    expect(fingerprintIssue(ROOT, "m", issue({ code: "OTHER" }))).not.toBe(base);
    expect(fingerprintIssue(ROOT, "m", issue({ location: { file: "src/other.ts" } }))).not.toBe(base);
    expect(fingerprintIssue(ROOT, "m", issue({ message: "Different" }))).not.toBe(base);
  });

  test("treats Windows, absolute and ./ paths like the same project-relative path", () => {
    const relative = fingerprintIssue(ROOT, "m", issue({ location: { file: "src/db.ts" } }));
    expect(fingerprintIssue(ROOT, "m", issue({ location: { file: "src\\db.ts" } }))).toBe(relative);
    expect(fingerprintIssue(ROOT, "m", issue({ location: { file: "./src/db.ts" } }))).toBe(relative);
    expect(fingerprintIssue(ROOT, "m", issue({ location: { file: path.join(ROOT, "src", "db.ts") } }))).toBe(relative);
  });

  test("a finding without a location still has a fingerprint", () => {
    const noLocation: AuditIssue = { code: "X", severity: "info", title: "t", message: "m", tags: [] };
    expect(fingerprintIssue(ROOT, "m", noLocation)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("buildBaseline", () => {
  test("merges identical findings into one entry with a count", () => {
    const baseline = buildBaseline(ROOT, [result([issue(), issue({ location: { file: "src/db.ts", line: 99 } })])]);
    expect(baseline.entries).toHaveLength(1);
    expect(baseline.entries[0]?.count).toBe(2);
    expect(baseline.entries[0]?.file).toBe("src/db.ts");
  });

  test("is sorted, so the file diffs cleanly", () => {
    const baseline = buildBaseline(ROOT, [
      result([issue({ location: { file: "z.ts" } }), issue({ location: { file: "a.ts" } })]),
    ]);
    expect(baseline.entries.map((entry) => entry.file)).toEqual(["a.ts", "z.ts"]);
  });

  test("records scan-layer findings too", () => {
    const baseline = buildBaseline(ROOT, [scanResult([scanIssue("high")])]);
    expect(baseline.entries).toHaveLength(1);
    expect(baseline.entries[0]?.module).toBe("scan");
  });
});

describe("applyBaseline", () => {
  test("hides accepted findings even after their line moved", () => {
    const baseline = buildBaseline(ROOT, [result([issue({ location: { file: "src/db.ts", line: 42 } })])]);
    const now = [result([issue({ location: { file: "src/db.ts", line: 50 } })])];
    const applied = applyBaseline(ROOT, now, baseline);
    expect(applied.results[0]?.issues).toEqual([]);
    expect(applied.results[0]?.status).toBe("ok");
    expect(applied.summary).toEqual({ issues: 1, resolved: 0 });
  });

  test("keeps a new finding", () => {
    const baseline = buildBaseline(ROOT, [result([issue()])]);
    const fresh = issue({ code: "NEW", location: { file: "src/new.ts", line: 1 } });
    const applied = applyBaseline(ROOT, [result([issue(), fresh])], baseline);
    expect(applied.results[0]?.issues).toEqual([fresh]);
    expect(applied.summary.issues).toBe(1);
  });

  test("a second identical finding next to a known one is new", () => {
    const baseline = buildBaseline(ROOT, [result([issue()])]);
    const applied = applyBaseline(ROOT, [result([issue(), issue({ location: { file: "src/db.ts", line: 80 } })])], baseline);
    expect(applied.results[0]?.issues).toHaveLength(1);
    expect(applied.summary.issues).toBe(1);
  });

  test("counts accepted findings that no longer occur", () => {
    const baseline = buildBaseline(ROOT, [result([issue(), issue({ code: "GONE", location: { file: "src/old.ts" } })])]);
    const applied = applyBaseline(ROOT, [result([issue()])], baseline);
    expect(applied.summary).toEqual({ issues: 1, resolved: 1 });
  });

  test("a result with nothing to hide is returned as it was", () => {
    const baseline = buildBaseline(ROOT, [result([issue()])]);
    const other = result([issue({ code: "OTHER" })], "other-guard");
    expect(applyBaseline(ROOT, [other], baseline).results[0]).toBe(other);
  });

  test("a result keeps the status its remaining findings imply", () => {
    const baseline = buildBaseline(ROOT, [result([issue({ severity: "error" })])]);
    const warning = issue({ code: "W", severity: "warning", location: { file: "w.ts" } });
    const applied = applyBaseline(ROOT, [result([issue({ severity: "error" }), warning])], baseline);
    expect(applied.results[0]?.status).toBe("warning");
  });
});

describe("applyBaseline on the scan layer", () => {
  test("accepting the only blocking finding lifts the blocking flag and the exit code", () => {
    const run = scanResult([scanIssue("high")]);
    const applied = applyBaseline(ROOT, [run], buildBaseline(ROOT, [run]));
    expect(applied.results[0]?.issues).toEqual([]);
    expect(applied.results[0]?.scan).toMatchObject({ hasBlockingIssues: false, exitCode: 0 });
    expect(applied.results[0]?.status).toBe("ok");
  });

  test("a new blocking finding keeps the run blocking", () => {
    const old = scanResult([scanIssue("high")]);
    const now = scanResult([scanIssue("high"), scanIssue("critical", { code: "OSV_NEW", message: "other is vulnerable" })]);
    const applied = applyBaseline(ROOT, [now], buildBaseline(ROOT, [old]));
    expect(applied.results[0]?.issues).toHaveLength(1);
    expect(applied.results[0]?.scan).toMatchObject({ hasBlockingIssues: true, exitCode: 1 });
  });

  test("in build mode a remaining medium finding does not block, in prod mode it does", () => {
    const old = scanResult([scanIssue("high")]);
    const medium = scanIssue("medium", { code: "OSV_MED", message: "medium problem" });
    const build = applyBaseline(ROOT, [scanResult([scanIssue("high"), medium], "build")], buildBaseline(ROOT, [old]));
    expect(build.results[0]?.scan).toMatchObject({ hasBlockingIssues: false, exitCode: 0 });
    const prod = applyBaseline(ROOT, [scanResult([scanIssue("high"), medium], "prod")], buildBaseline(ROOT, [old]));
    expect(prod.results[0]?.scan).toMatchObject({ hasBlockingIssues: true, exitCode: 1 });
  });

  test("a scanner failure (exit 3) and its error status are never lifted", () => {
    const run = { ...scanResult([scanIssue("high")], "build", 3), status: "error" as const };
    const applied = applyBaseline(ROOT, [run], buildBaseline(ROOT, [run]));
    expect(applied.results[0]?.scan).toMatchObject({ exitCode: 3 });
    expect(applied.results[0]?.status).toBe("error");
  });
});

describe("applyBaseline prune", () => {
  test("keeps only what still occurs, with the counts that still occur", () => {
    const gone = issue({ code: "GONE", location: { file: "src/old.ts" } });
    const baseline = buildBaseline(ROOT, [result([issue(), issue(), gone])]);
    const applied = applyBaseline(ROOT, [result([issue()])], baseline);
    const kept = applied.pruned.entries;
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ code: "HARDCODED_SECRET", count: 1 });
  });

  test("never adds a new finding", () => {
    const baseline = buildBaseline(ROOT, [result([issue()])]);
    const applied = applyBaseline(ROOT, [result([issue(), issue({ code: "NEW", location: { file: "n.ts" } })])], baseline);
    expect(applied.pruned).toEqual(baseline);
  });
});

describe("baseline file", () => {
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-baseline-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("a written file reads back unchanged, creating its folder", () => {
    const file = path.join(dir, "nested", DEFAULT_BASELINE_FILE);
    const baseline = buildBaseline(ROOT, [result([issue()])]);
    writeBaseline(dir, file, baseline);
    expect(readBaseline(file)).toEqual(baseline);
    expect(fs.readFileSync(file, "utf8").endsWith("\n")).toBe(true);
  });

  test("a missing file says how to create it", () => {
    expect(() => readBaseline(path.join(dir, "none.json"))).toThrow(/not found.*--update-baseline/);
  });

  test("a file that is not JSON is refused", () => {
    const file = path.join(dir, "bad.json");
    fs.writeFileSync(file, "{ not json");
    expect(() => readBaseline(file)).toThrow(/not valid JSON/);
  });

  test.each([
    ["an unknown version", { version: 2, entries: [] }],
    ["no entries list", { version: 1 }],
    ["an array", []],
    ["a malformed entry", { version: 1, entries: [{ fingerprint: "a" }] }],
    ["a zero count", { version: 1, entries: [{ fingerprint: "a", module: "m", code: "c", file: "f", message: "x", count: 0 }] }],
  ])("%s is refused", (_name, content) => {
    const file = path.join(dir, "format.json");
    fs.writeFileSync(file, JSON.stringify(content));
    expect(() => readBaseline(file)).toThrow(/unknown format/);
  });

  test("relative paths resolve against the project root, absolute ones stay", () => {
    expect(resolveBaselinePath(ROOT, ".muraqib-baseline.json")).toBe(path.join(ROOT, ".muraqib-baseline.json"));
    expect(resolveBaselinePath(ROOT, path.join(dir, "b.json"))).toBe(path.join(dir, "b.json"));
  });
});
