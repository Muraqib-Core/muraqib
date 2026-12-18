import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { AgentIssue } from "../../../../src/agent/types.js";
import { formatFixReport } from "../../../../src/agent-v2/fix/report.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { attribution, suppressedSentence, suppressionFor, suppressionTotals } from "../../../../src/agent-v2/fix/suppress.js";
import { createPlan, collectIssues } from "../../../../src/agent-v2/planner.js";
import { fakeSecret } from "../support.js";
import { put } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const PACKAGE = JSON.stringify({ name: "api", version: "1.0.0", description: "d", license: "MIT", engines: { node: ">=18" }, scripts: { test: "echo ok" } });
/** The documented false positive: a plain word assigned to a password-like key. */
const FALSE_POSITIVE = "export const routes = {\n  RESET_PASSWORD: 'reset-password',\n};\n";

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-suppress-"));
  roots.push(root);
  put(root, "package.json", PACKAGE);
  put(root, "tsconfig.json", "{}");
  put(root, ".gitignore", "node_modules\n");
  put(root, ".eslintignore", "dist\n");
  for (const [file, text] of Object.entries(files)) put(root, file, text);
  return root;
}

async function secretIssues(root: string): Promise<AgentIssue[]> {
  const collected = await collectIssues(root);
  if (!collected.ok) throw new Error(collected.error);
  return collected.issues.filter((i) => i.module === "secret-guard");
}

describe("suppressionFor", () => {
  test("hides a likely false positive with one trailing marker and nothing else", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const [found] = await secretIssues(root);
    expect(found).toBeDefined();
    const made = suppressionFor(found as NonNullable<typeof found>, root);
    if (typeof made === "string") throw new Error(made);
    expect(made.fix.fixClass).toBe("secret-ignore");
    expect(made.fix.edits[0]?.content).toBe("export const routes = {\n  RESET_PASSWORD: 'reset-password', // muraqib-ignore-secret\n};\n");
  });

  test("keeps CRLF", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE.replace(/\n/g, "\r\n") });
    const [found] = await secretIssues(root);
    const made = suppressionFor(found as NonNullable<typeof found>, root);
    if (typeof made === "string") throw new Error(made);
    expect(made.fix.edits[0]?.content).toBe("export const routes = {\r\n  RESET_PASSWORD: 'reset-password', // muraqib-ignore-secret\r\n};\r\n");
  });

  test("never offers a real secret, a non-comment file or an unsafe line", async () => {
    const real = project({ "src/k.ts": `export const apiKey = "${fakeSecret()}";\n` });
    const [realIssue] = await secretIssues(real);
    expect(suppressionFor(realIssue as NonNullable<typeof realIssue>, real)).toBe("the plan does not call this a likely false positive, so it is never suppressed");

    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const [found] = await secretIssues(root);
    const issue = found as NonNullable<typeof found>;
    expect(suppressionFor({ ...issue, file: "data.json" }, root)).toContain("not a JavaScript or TypeScript file");
    expect(suppressionFor({ ...issue, module: "other" }, root)).toContain("not a secret finding");
    expect(suppressionFor({ ...issue, file: "src/missing.ts" }, root)).toBe("cannot read src/missing.ts");

    const open = project({ "src/t.ts": "export const t = {\n  RESET_PASSWORD: `reset-password\n  more`,\n};\n" });
    const openIssue = (await secretIssues(open))[0];
    if (openIssue !== undefined) expect(typeof suppressionFor(openIssue, open)).toBe("string");
  });
});

describe("numbers and sentences", () => {
  test("hidden findings are named apart from fixes and the drop is attributed", () => {
    expect(suppressedSentence(1)).toBe("1 finding suppressed with muraqib-ignore-secret (not fixed)");
    expect(suppressedSentence(3)).toBe("3 findings suppressed with muraqib-ignore-secret (not fixed)");
    expect(attribution(10, 5, 2)).toBe("5 fewer: 3 from fixes, 2 hidden by suppression, not fixed");
    expect(attribution(10, 8, 2)).toBe("2 fewer: 0 from fixes, 2 hidden by suppression, not fixed");
    expect(attribution(10, 10, 2)).toContain("the count did not drop");
    expect(attribution(10, 5, 0)).toBeUndefined();
    expect(suppressionTotals(undefined)).toEqual({ suppressed: 0, offered: 0 });
  });
});

describe("runFixSession with --offer-ignore-secret", () => {
  test("without the option nothing is ever suppressed, however sure the plan is", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(result.suppressions).toBeUndefined();
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(FALSE_POSITIVE);
    expect(formatFixReport(result)).not.toContain("muraqib-ignore-secret");
  });

  test("propose mode lists it, writes nothing and keeps it out of the patch", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, suppress: {} });
    expect(result.suppressions?.map((o) => o.status)).toEqual(["verified"]);
    expect(result.patch).toBe("");
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(FALSE_POSITIVE);
    expect(formatFixReport(result)).toContain("Hidden:   0 findings suppressed with muraqib-ignore-secret (not fixed)");
    expect(formatFixReport(result)).toContain("Offered:  1 more could be suppressed");
  });

  test("apply mode without a yes writes nothing", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const no = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true, suppress: { confirm: async () => false } });
    expect(no.suppressions?.map((o) => o.status)).toEqual(["declined"]);
    const none = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true, suppress: {} });
    expect(none.suppressions?.map((o) => o.status)).toEqual(["declined"]);
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(FALSE_POSITIVE);
  });

  test("a confirmed suppression is counted apart from the fixes and the drop says it came from hiding", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const asked: string[] = [];
    const result = await runFixSession({
      projectRoot: root,
      mode: "apply",
      fixers: DEFAULT_FIXERS,
      approve: async () => true,
      suppress: { confirm: async (fix) => (asked.push(fix.title), true) },
    });
    expect(asked).toHaveLength(1);
    expect(result.outcomes.filter((o) => o.status === "applied")).toEqual([]);
    expect(result.suppressions?.map((o) => o.status)).toEqual(["applied"]);
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toContain("// muraqib-ignore-secret");
    const report = formatFixReport(result);
    expect(report).toContain("Kept:     0 fixes");
    expect(report).toContain("Hidden:   1 finding suppressed with muraqib-ignore-secret (not fixed)");
    expect(report).toMatch(/Issues:\s+\d+ -> \d+ \(1 fewer: 0 from fixes, 1 hidden by suppression, not fixed\)/);
    expect((await createPlan({ projectRoot: root })).steps.some((s) => s.code.startsWith("SECRET_"))).toBe(false);
  });

  test("a real secret in the same project is moved to the environment, never suppressed", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE, "src/k.ts": `export const apiKey = "${fakeSecret()}";\n` });
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true, suppress: { confirm: async () => true } });
    expect(readFileSync(join(root, "src/k.ts"), "utf-8")).toContain("process.env.");
    expect(readFileSync(join(root, "src/k.ts"), "utf-8")).not.toContain("muraqib-ignore-secret");
    expect(result.suppressions).toHaveLength(1);
  });

  test("a second run changes nothing", async () => {
    const root = project({ "src/routes.ts": FALSE_POSITIVE });
    const options = { projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true, suppress: { confirm: async () => true } } as const;
    await runFixSession(options);
    const once = readFileSync(join(root, "src/routes.ts"), "utf-8");
    const again = await runFixSession(options);
    expect(again.suppressions).toEqual([]);
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(once);
  });
});
