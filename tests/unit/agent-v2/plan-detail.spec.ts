import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AgentIssue } from "../../../src/agent/types.js";
import { explainPlan } from "../../../src/agent-v2/explain/explainer.js";
import { ExplainCache } from "../../../src/agent-v2/explain/cache.js";
import { redactText } from "../../../src/agent-v2/explain/redact.js";
import { manualExplanation, templateExplanation } from "../../../src/agent-v2/explain/templates.js";
import { formatPlanJson, formatPlanText } from "../../../src/agent-v2/format.js";
import { planFromIssues } from "../../../src/agent-v2/planner.js";

const ADVICE = "Keep the useEffect callback synchronous: declare an async function inside it and call it.";

function issue(extra: Partial<AgentIssue>): AgentIssue {
  return { id: "i1", module: "react-guard", code: "REACT_ASYNC_EFFECT", severity: "warning", title: "Async effect callback", message: "The callback of useEffect in src/App.tsx:4 is async", file: "src/App.tsx", line: 4, recommendation: ADVICE, tags: [], ...extra };
}

const plan = (issues: AgentIssue[]) => planFromIssues("/p", issues);

describe("plan text for manual steps", () => {
  test("shows what was found and the audit's advice", () => {
    const text = formatPlanText(plan([issue({})]));
    expect(text).toContain("   what: The callback of useEffect in src/App.tsx:4 is async");
    expect(text).toContain(`   advice: ${ADVICE}`);
  });

  test("a step a fixer repairs stays short: no what/advice lines", () => {
    const fixable = issue({ id: "f1", module: "async-guard", code: "ASYNC_MISSING_AWAIT", title: "Async Pattern Issue", message: "Missing await for async call: src/a.ts:3", file: "src/a.ts", line: 3, recommendation: "Use async/await and proper error handling" });
    const text = formatPlanText(plan([fixable]));
    expect(text).toContain("floating-promise");
    expect(text).not.toContain("what:");
    expect(text).not.toContain("advice:");
  });

  test("a manual step without advice prints no advice line", () => {
    const { recommendation: _drop, ...bare } = issue({});
    void _drop;
    expect(formatPlanText(plan([bare as AgentIssue]))).not.toContain("advice:");
  });

  test("a Windows-style file path is printed with forward slashes", () => {
    const text = formatPlanText(plan([issue({ file: "src\\components\\App.tsx" })]));
    expect(text).toContain("src/components/App.tsx:4");
    expect(text).not.toContain("src\\components");
  });

  test("the JSON carries the recommendation of a manual step and stays redacted", () => {
    const token = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
    const json = JSON.parse(formatPlanJson(plan([issue({ recommendation: `Rotate ${token} now` })]))) as { steps: { recommendation?: string }[] };
    expect(json.steps[0]?.recommendation).toContain("Rotate");
    expect(json.steps[0]?.recommendation).not.toContain(token);
  });
});

describe("masked previews never reach the plan", () => {
  test("redactText removes the audit's masked preview of a value", () => {
    expect(redactText("Stripe secret key (sk******************************************678) at src/a.ts:1")).toBe("Stripe secret key ([REDACTED]) at src/a.ts:1");
    expect(redactText("Bearer authentication token (Be******************************************789)")).not.toMatch(/\*{6}/);
  });

  test("a few asterisks in ordinary text are left alone", () => {
    expect(redactText("use **bold** or a*b")).toBe("use **bold** or a*b");
  });

  test("the plan detail has no first or last characters of the value", () => {
    const text = formatPlanText(plan([issue({ module: "secret-guard", code: "SECRET_BEARER_TOKEN", title: "Possible secret", message: "Bearer authentication token (Be******************************************789) at src/client.ts:2", file: "src/client.ts", line: 2, recommendation: "Load it from the environment." })]));
    expect(text).toContain("[REDACTED]");
    expect(text).not.toContain("789");
    expect(text).not.toMatch(/\*{6}/);
  });
});

describe("plan --explain without a key", () => {
  let cacheDir: string;
  let noKey: { apiKey: undefined; cache: ExplainCache };
  let saved: string | undefined;
  let savedGoogle: string | undefined;
  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "agent-explain-"));
    noKey = { apiKey: undefined, cache: new ExplainCache(cacheDir) };
    saved = process.env.GEMINI_API_KEY;
    savedGoogle = process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
  });
  afterEach(() => {
    rmSync(cacheDir, { recursive: true, force: true });
    if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
    if (savedGoogle !== undefined) process.env.GOOGLE_API_KEY = savedGoogle;
    vi.restoreAllMocks();
  });

  test("a manual step explains itself with the recommendation, not the generic line", async () => {
    const out = await explainPlan(plan([issue({})]), { lang: "en" }, noKey);
    const explanation = out.steps[0]?.explanation ?? "";
    expect(explanation).toBe(manualExplanation(ADVICE, "en"));
    expect(explanation).toContain(ADVICE);
    expect(explanation).not.toBe(templateExplanation("manual", "en"));
    expect(out.explainer?.mode).toBe("fallback");
  });

  test("the printed plan says the advice once", async () => {
    const out = await explainPlan(plan([issue({})]), { lang: "en" }, noKey);
    const text = formatPlanText(out);
    expect(text.split(ADVICE).length - 1).toBe(1);
    expect(text).toContain("explain: No automatic fix. Recommended:");
  });

  test("Arabic keeps the audit's advice and says it in Arabic around it", async () => {
    const out = await explainPlan(plan([issue({})]), { lang: "ar" }, noKey);
    expect(out.steps[0]?.explanation).toBe(`لا يوجد إصلاح تلقائي. التوصية: ${ADVICE}`);
  });

  test("a manual step with no advice still gets the built-in manual line", async () => {
    const { recommendation: _drop, ...bare } = issue({});
    void _drop;
    const out = await explainPlan(plan([bare as AgentIssue]), { lang: "en" }, noKey);
    expect(out.steps[0]?.explanation).toBe(templateExplanation("manual", "en"));
  });

  test("a step a fixer repairs keeps its fix-class explanation", async () => {
    const fixable = issue({ id: "f1", module: "async-guard", code: "ASYNC_MISSING_AWAIT", file: "src/a.ts", line: 3 });
    const out = await explainPlan(plan([fixable]), { lang: "en" }, noKey);
    expect(out.steps[0]?.explanation).toBe(templateExplanation("floating-promise", "en"));
  });
});
