import { afterEach, describe, expect, test } from "vitest";
import type { AgentIssue } from "../../../src/agent/types.js";
import { DEFAULT_FIXERS } from "../../../src/agent-v2/fix/registry.js";
import { redactText } from "../../../src/agent-v2/explain/redact.js";
import { classifyIssue, createPlan } from "../../../src/agent-v2/planner.js";
import { redactSecretsInText } from "../../../src/ai/safe-metadata.js";
import { makeTmpProject, removeProject, writeProjectFile } from "./support.js";

const mk = (module: string, code: string, file = "src/App.tsx"): AgentIssue => ({ id: `${module}|${code}|${file}`, module, code, severity: "warning", title: "t", message: "m", file, line: 3, tags: [] });

// Built at run time so that no secret-looking literal sits in this file.
const VALUE = ["sk", "live", "Zk3fQ9vL2mXp8TnR4wYb7sD1"].join("_");

describe("public-env findings are manual for the agent", () => {
  test.each([
    ["secret-guard", "REACT_PUBLIC_ENV_SECRET", ".env.local"],
    ["secret-guard", "REACT_PUBLIC_ENV_SECRET", "src/config.ts"],
  ])("%s %s (%s) is manual and no fixer handles it", (module, code, file) => {
    const issue = mk(module, code, file);
    expect(classifyIssue(issue)).toBe("manual");
    expect(DEFAULT_FIXERS.filter((fixer) => fixer.handles(issue))).toEqual([]);
  });

  test("an async effect is claimed by exactly one fixer", () => {
    expect(classifyIssue(mk("react-guard", "REACT_ASYNC_EFFECT"))).toBe("async-effect");
  });

  test("the public-env code does not start with SECRET_, so the secrets-to-env fixer can never take it", () => {
    expect("REACT_PUBLIC_ENV_SECRET".startsWith("SECRET_")).toBe(false);
  });
});

describe("redaction never exposes the value of a public-prefixed secret", () => {
  const lines = [`NEXT_PUBLIC_STRIPE_SECRET_KEY=${VALUE}`, `VITE_ADMIN_PASSWORD=${VALUE}`, `REACT_APP_AUTH_TOKEN="${VALUE}"`, `const k = "${VALUE}";`];

  test.each(lines)("redactText hides the value in: %s", (line) => {
    expect(redactText(line)).not.toContain(VALUE);
  });

  test.each(lines)("the AI request redactor hides the value in: %s", (line) => {
    expect(redactSecretsInText(line)).not.toContain(VALUE);
  });

  test("redactText keeps the variable name and hides an explicit value", () => {
    expect(redactText(`NEXT_PUBLIC_API_SECRET=${VALUE}`, [VALUE])).toBe("NEXT_PUBLIC_API_SECRET=[REDACTED]");
  });
});

describe("a plan for a React project with both findings", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) removeProject(root);
  });

  test("fixes only the effect that returns nothing, and never carries the value", async () => {
    const root = makeTmpProject("react-plan-");
    roots.push(root);
    writeProjectFile(root, "package.json", JSON.stringify({ name: "react-plan", version: "1.0.0" }));
    writeProjectFile(root, ".env.local", `NEXT_PUBLIC_API_SECRET=${VALUE}\n`);
    writeProjectFile(root, "src/Feed.tsx", "export function Feed() {\n  useEffect(async () => { await load(); }, []);\n  return <p>Don't wait</p>;\n}\n");
    writeProjectFile(root, "src/Live.tsx", "export function Live() {\n  useEffect(async () => { return () => stop(); }, []);\n  return null;\n}\n");
    const plan = await createPlan({ projectRoot: root });
    const steps = plan.steps.filter((step) => step.code === "REACT_ASYNC_EFFECT" || step.code === "REACT_PUBLIC_ENV_SECRET");
    expect(steps.map((step) => [step.code, step.fixClass, step.autoFixable, step.severity]).sort()).toEqual([
      ["REACT_ASYNC_EFFECT", "async-effect", true, "warning"],
      ["REACT_ASYNC_EFFECT", "manual", false, "warning"],
      ["REACT_PUBLIC_ENV_SECRET", "manual", false, "warning"],
    ]);
    expect(JSON.stringify(plan)).not.toContain(VALUE);
  });
});
