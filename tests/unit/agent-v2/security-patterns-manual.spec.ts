import { afterEach, describe, expect, test } from "vitest";
import type { AgentIssue } from "../../../src/agent/types.js";
import { DEFAULT_FIXERS } from "../../../src/agent-v2/fix/registry.js";
import { redactText } from "../../../src/agent-v2/explain/redact.js";
import { classifyIssue, createPlan } from "../../../src/agent-v2/planner.js";
import { redactSecretsInText } from "../../../src/ai/safe-metadata.js";
import { makeTmpProject, removeProject, writeProjectFile } from "./support.js";

const CODES = ["SEC_TLS_DISABLED", "SEC_WEAK_SECRET", "SEC_EVAL_INPUT", "SEC_EXEC_INPUT", "SEC_SQL_CONCAT"] as const;

const mk = (code: string, file = "src/server.js"): AgentIssue => ({ id: `security-patterns-guard|${code}|${file}`, module: "security-patterns-guard", code, severity: "warning", title: "t", message: "m", file, line: 3, tags: [] });

// Built at run time so that no secret-looking literal sits in this file.
const VALUE = ["Zk3fQ9vL2mXp8TnR", "4wYb7sD1"].join("");

describe("security-patterns-guard findings are manual for the agent", () => {
  test.each(CODES)("%s is manual and no fixer handles it", (code) => {
    const issue = mk(code);
    expect(classifyIssue(issue)).toBe("manual");
    expect(DEFAULT_FIXERS.filter((fixer) => fixer.handles(issue))).toEqual([]);
  });

  test("no code starts with SECRET_, so the secrets-to-env fixer can never take it", () => {
    for (const code of CODES) expect(code.startsWith("SECRET_")).toBe(false);
  });

  test("a Windows-style path does not change the classification", () => {
    expect(classifyIssue(mk("SEC_WEAK_SECRET", "src\\server.js"))).toBe("manual");
  });
});

describe("redaction never exposes a secret value next to a SEC_ message", () => {
  const lines = [`const jwtSecret = "${VALUE}";`, `SESSION_SECRET="${VALUE}"`];

  test.each(lines)("redactText hides the value in: %s", (line) => {
    expect(redactText(line, [VALUE])).not.toContain(VALUE);
  });

  test("redactText hides an explicit value in a fallback expression", () => {
    expect(redactText(`const s = process.env.JWT_SECRET || "${VALUE}";`, [VALUE])).not.toContain(VALUE);
  });

  test("the AI request redactor hides a value assigned to a secret-named variable", () => {
    expect(redactSecretsInText(`SESSION_SECRET="${VALUE}"`)).not.toContain(VALUE);
  });
});

describe("a plan for a project with insecure patterns", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) removeProject(root);
  });

  test("lists them as manual warnings and never carries the value", async () => {
    const root = makeTmpProject("sec-plan-");
    roots.push(root);
    writeProjectFile(root, "package.json", JSON.stringify({ name: "sec-plan", version: "1.0.0" }));
    writeProjectFile(
      root,
      "src/server.js",
      [`const jwtSecret = process.env.JWT_SECRET || "${VALUE}";`, "const agent = { rejectUnauthorized: false };", "module.exports = { jwtSecret, agent };", ""].join("\r\n"),
    );
    const plan = await createPlan({ projectRoot: root });
    const steps = plan.steps.filter((step) => step.code.startsWith("SEC_"));
    expect(steps.map((step) => [step.code, step.fixClass, step.autoFixable, step.severity]).sort()).toEqual([
      ["SEC_TLS_DISABLED", "manual", false, "warning"],
      ["SEC_WEAK_SECRET", "manual", false, "warning"],
    ]);
    expect(JSON.stringify(plan)).not.toContain(VALUE);
  });
});
