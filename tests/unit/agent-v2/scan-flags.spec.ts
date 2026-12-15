import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AgentIssue } from "../../../src/agent/types.js";

const calls = vi.hoisted(() => ({ list: [] as { osv?: boolean | undefined; docker?: boolean | undefined }[] }));
vi.mock("../../../src/agent/run-audit-for-agent.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/agent/run-audit-for-agent.js")>();
  return {
    ...original,
    runAuditForAgent: (...args: Parameters<typeof original.runAuditForAgent>): ReturnType<typeof original.runAuditForAgent> => {
      calls.list.push({ osv: args[0]?.osv, docker: args[0]?.docker });
      return original.runAuditForAgent(...args);
    },
  };
});

import { runAgentCli } from "../../../src/agent-v2/cli.js";
import { runFixCli } from "../../../src/agent-v2/fix-cli.js";
import { runPrDescriptionCli } from "../../../src/agent-v2/pr-description-cli.js";
import { buildPrDescription } from "../../../src/agent-v2/pr-description.js";
import { runFixSession } from "../../../src/agent-v2/fix/session.js";
import { formatPlanText } from "../../../src/agent-v2/format.js";
import { createPlan, planFromIssues, rankIssues } from "../../../src/agent-v2/planner.js";
import { badProject, fakeFixer } from "./fix/helpers.js";

const roots: string[] = [];
function project(): string {
  const root = badProject();
  roots.push(root);
  return root;
}
let out: string[];
beforeEach(() => {
  calls.list = [];
  out = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

const scanIssue = (extra: Partial<AgentIssue> = {}): AgentIssue => ({
  id: "scan1",
  module: "scan",
  code: "OSV_VULNERABLE_DEPENDENCY",
  severity: "error",
  title: "Vulnerable dependency",
  message: "lodash 4.17.0 has known advisories",
  tags: [],
  recommendation: "Upgrade lodash to >= 4.17.21",
  ...extra,
});

describe("scan-layer issues in the plan", () => {
  test("an issue with no file and no line is a manual step that keeps the scan recommendation", () => {
    const [step] = rankIssues([scanIssue()]);
    expect(step).toMatchObject({ fixClass: "manual", autoFixable: false, module: "scan", recommendation: "Upgrade lodash to >= 4.17.21" });
    expect(step?.file).toBeUndefined();
    expect(step?.line).toBeUndefined();
    expect(step?.reasons).toContain("outside src/");
  });

  test("scan issues sort after auto-fixable ones of the same severity and never crash the ranking", () => {
    const fixable: AgentIssue = { id: "f1", module: "async-guard", code: "ASYNC_FLOATING_PROMISE", severity: "error", title: "t", message: "m", tags: [], file: "src/a.ts", line: 3 };
    const steps = rankIssues([scanIssue(), fixable, scanIssue({ id: "scan2", file: "package-lock.json" })]);
    expect(steps.map((s) => s.issueId)).toEqual(["f1", "scan1", "scan2"]);
  });

  test("the recommendation is redacted; scan and manual steps carry one, a step a fixer repairs does not", () => {
    const token = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
    const fixable: AgentIssue = { ...scanIssue({ id: "fp", module: "async-guard", code: "ASYNC_MISSING_AWAIT", file: "src/a.ts", line: 1 }), recommendation: "Use async/await" };
    const steps = rankIssues([scanIssue({ recommendation: `Rotate ${token}` }), { ...scanIssue({ id: "x", module: "config-guard", code: "CONFIG_X" }), recommendation: "do something" }, fixable]);
    const byId = (id: string): string | undefined => steps.find((s) => s.issueId === id)?.recommendation;
    expect(byId("scan1")).toBeDefined();
    expect(byId("scan1")).not.toContain(token);
    expect(byId("x")).toBe("do something");
    expect(byId("fp")).toBeUndefined();
  });

  test("the text plan prints the advice and a missing file as (no file)", () => {
    const text = formatPlanText(planFromIssues("/p", [scanIssue()]));
    expect(text).toContain("(no file)");
    expect(text).toContain("advice: Upgrade lodash to >= 4.17.21");
  });
});

describe("--osv / --docker are off by default", () => {
  test("createPlan sends neither flag unless asked", async () => {
    await createPlan({ projectRoot: project() });
    expect(calls.list).toEqual([{ osv: undefined, docker: undefined }]);
  });

  test("plan, fix and pr-description pass the flags through to the audit", async () => {
    const root = project();
    expect(await runAgentCli(["plan", "--project", root, "--osv", "--docker", "--json", "--module", "async"])).toBeLessThanOrEqual(3);
    expect(calls.list[0]).toEqual({ osv: true, docker: true });
    calls.list = [];
    await runFixCli(["--project", root, "--osv", "--out", `${root}/p.patch`, "--max-fixes", "1"]);
    expect(calls.list[0]).toEqual({ osv: true, docker: false });
    calls.list = [];
    await runPrDescriptionCli(["--project", root, "--docker", "--json"]);
    expect(calls.list[0]).toEqual({ osv: false, docker: true });
  });

  test("the help texts list both flags", async () => {
    await runAgentCli(["--help"]);
    await runAgentCli(["plan", "--bogus"]);
    await runFixCli(["--help"]);
    await runPrDescriptionCli(["--help"]);
    const text = out.join("");
    expect(text.match(/--osv/g)?.length).toBeGreaterThanOrEqual(3);
    expect(text.match(/--docker/g)?.length).toBeGreaterThanOrEqual(3);
    expect(text).toContain("always offline");
  });
});

describe("fix verification stays offline", () => {
  test("with scan flags only the plan audits use them; every verification audit is offline", async () => {
    const root = project();
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: [fakeFixer()], scan: { osv: true, docker: true } });
    expect(result.outcomes.some((o) => o.status === "verified")).toBe(true);
    const online = calls.list.filter((c) => c.osv === true || c.docker === true).length;
    const offline = calls.list.length - online;
    expect(online).toBeGreaterThan(0);
    expect(offline).toBeGreaterThanOrEqual(2); // baseline + after-fix audit of the verified fix
    for (const verification of result.outcomes.map((o) => o.verification)) expect(verification?.accepted).toBe(true);
  });

  test("pr-description with scan flags plans online and verifies offline", async () => {
    await buildPrDescription({ projectRoot: project(), fixers: [fakeFixer()], scan: { osv: true } });
    expect(calls.list[0]).toEqual({ osv: true, docker: undefined });
    expect(calls.list.some((c) => c.osv !== true)).toBe(true);
  });
});
