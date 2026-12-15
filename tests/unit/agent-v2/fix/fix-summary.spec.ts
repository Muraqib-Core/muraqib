import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { formatFixReport, formatFixSummary } from "../../../../src/agent-v2/fix/report.js";
import { runFixSession, type FixOutcome, type FixSessionResult } from "../../../../src/agent-v2/fix/session.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../support.js";
import { fixOf } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

/** A small app with floating promises, two hardcoded secrets in different lines and undocumented env reads. */
function app(): string {
  const root = makeTmpProject("agent-summary-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "s", version: "1.0.0", description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "echo ok" } }));
  writeProjectFile(root, "tsconfig.json", "{}");
  writeProjectFile(root, ".gitignore", "node_modules\n.env\n");
  writeProjectFile(root, ".eslintignore", "dist\n");
  writeProjectFile(root, "src/server.ts", ["async function save(): Promise<void> {}", "export async function handler(): Promise<void> {", "  save();", "  console.log(process.env.DATABASE_URL);", "}", ""].join("\n"));
  writeProjectFile(root, "src/keys.ts", [`export const stripeKey = "${fakeSecret()}";`, `export const webhookKey = "${fakeSecret().replace("A1b2", "Z9y8")}";`, ""].join("\n"));
  return root;
}

describe("the 'after' number of a dry run matches what --apply leaves", () => {
  test("secret fixes are counted even though they are not in the patch", async () => {
    const root = app();
    const dry = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    const kept = dry.outcomes.filter((o) => o.status === "verified");
    expect(kept.filter((o) => o.fix.removesSecret).length).toBeGreaterThanOrEqual(2);
    expect(dry.patch).not.toContain(fakeSecret());

    const copy = join(root, "..", `${root.split(/[\\/]/).pop() ?? "x"}-apply`);
    roots.push(copy);
    cpSync(root, copy, { recursive: true });
    const real = await runFixSession({ projectRoot: copy, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true, reuseAudits: false });
    expect(real.outcomes.every((o) => o.status === "applied")).toBe(true);

    expect(dry.issuesBefore).toBe(real.issuesBefore);
    expect(dry.issuesAfter).toBe(real.issuesAfter);
    expect(dry.manualAfter).toBe(real.manualAfter);
    expect(dry.issuesAfter).toBeLessThan((dry.issuesBefore ?? 0) - 2);
    expect(dry.secretFixesUncounted).toBeUndefined();
    expect(readFileSync(join(copy, "src/keys.ts"), "utf-8")).not.toContain(fakeSecret());
  });

  test("a project with nothing to fix reports the same number twice", async () => {
    const root = makeTmpProject("agent-summary-clean-");
    roots.push(root);
    writeProjectFile(root, "package.json", JSON.stringify({ name: "c", version: "1.0.0" }));
    writeProjectFile(root, "src/a.ts", "export const a = 1;\n");
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.outcomes).toHaveLength(0);
    expect(result.issuesAfter).toBe(result.issuesBefore);
    expect(rmSyncSafe(root)).toBe(true);
  });

  test("declining a secret fix in apply mode leaves it in the count", async () => {
    const root = app();
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async (fix) => !fix.removesSecret, reuseAudits: false });
    expect(result.outcomes.some((o) => o.status === "declined")).toBe(true);
    expect((result.issuesAfter ?? 0)).toBeGreaterThan(0);
    expect(result.issuesAfter).toBeLessThan(result.issuesBefore ?? 0);
  });
});

function rmSyncSafe(path: string): boolean {
  rmSync(path, { recursive: true, force: true });
  return true;
}

function outcome(status: FixOutcome["status"], over: Partial<FixOutcome["fix"]> = {}, note?: string): FixOutcome {
  return { fix: fixOf({ title: `fix ${status}`, ...over }), status, ...(note === undefined ? {} : { note }) };
}
function result(over: Partial<FixSessionResult>): FixSessionResult {
  return { ok: true, mode: "propose", outcomes: [], decisions: [], skipped: [], patch: "", issuesBefore: 20, issuesAfter: 12, manualAfter: 9, ...over };
}
function withoutManual(): FixSessionResult {
  const { manualAfter: _drop, ...rest } = result({});
  void _drop;
  return rest;
}

describe("the summary block", () => {
  test("dry run: issues before -> after, kept, rejected with the reason, what is left", () => {
    const lines = formatFixSummary(
      result({
        outcomes: [outcome("verified"), outcome("verified", { removesSecret: true }), outcome("rejected", { title: "Add await to audit() in src/api.ts:11" }, "verify command failed: npm run type-check (exit 2)")],
        decisions: [{ issueId: "abc", question: "q", options: [] }],
        skipped: [{ issueId: "s1", reason: "r" }, { issueId: "s2", reason: "r" }],
      })
    );
    expect(lines).toEqual([
      "Summary",
      "  Issues:   20 -> 12 (8 fewer), as if every kept fix were applied",
      "  Kept:     2 fixes; 1 of them removes a secret, so it is not in the patch file (use --apply)",
      "  Rejected: 1",
      "     - Add await to audit() in src/api.ts:11: verify command failed: npm run type-check (exit 2)",
      "  Left for you: 9 manual item(s), 1 decision to make, 2 skipped",
    ]);
  });

  test("apply mode: no 'as if', and declined fixes are counted", () => {
    const lines = formatFixSummary(result({ mode: "apply", issuesAfter: 15, outcomes: [outcome("applied"), outcome("declined", {}, "not approved")] }));
    expect(lines).toContain("  Issues:   20 -> 15 (5 fewer)");
    expect(lines).toContain("  Kept:     1 fix");
    expect(lines).toContain("  Declined: 1 (you answered no)");
    expect(lines.join("\n")).not.toContain("as if");
  });

  test("no change, more issues, nothing left, and an uncounted secret fix are worded plainly", () => {
    expect(formatFixSummary(result({ issuesAfter: 20 })).join("\n")).toContain("20 -> 20 (no change)");
    expect(formatFixSummary(result({ issuesAfter: 22 })).join("\n")).toContain("20 -> 22 (2 more)");
    expect(formatFixSummary(result({ issuesAfter: 19 })).join("\n")).toContain("(1 fewer)");
    expect(formatFixSummary(withoutManual()).join("\n")).toContain("Left for you: nothing");
    expect(formatFixSummary(result({ secretFixesUncounted: true })).join("\n")).toContain("the secret fixes could not be counted");
  });

  test("the report ends with the summary, then the patch location", () => {
    const text = formatFixReport(result({ outcomes: [outcome("verified")] }), "/tmp/x/fix.patch");
    expect(text.indexOf("Summary")).toBeGreaterThan(text.indexOf("[verified]"));
    expect(text.indexOf("Patch written to /tmp/x/fix.patch")).toBeGreaterThan(text.indexOf("Summary"));
  });

  test("a failed audit still prints the plain failure line", () => {
    expect(formatFixReport({ ...result({}), ok: false, error: "boom" })).toBe("Muraqib agent fix failed: boom\n");
  });
});
