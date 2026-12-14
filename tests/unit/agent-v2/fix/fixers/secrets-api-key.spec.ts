import { afterEach, describe, expect, test } from "vitest";
import { SecretsToEnvFixer } from "../../../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import { verifyFix } from "../../../../../src/agent-v2/fix/verify.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

// Built from pieces so this file never contains a literal that looks like a credential.
const API_KEY = ["Zk3nQ8vT1xLp", "R7bW5mYc2HdE", "9sUaJf4GoN6iVt0q"].join("");
const STRIPE = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1"].join("_");
const BEARER = ["abcDEF123456", "ghiJKL789012"].join("");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-key-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
}

describe("secret-named assignments and the fixer", () => {
  test("an apiKey property is moved to process.env and the fix passes the verification gate", async () => {
    const root = project({ "src/mailer.ts": `export const mailer = { host: "smtp.internal", apiKey: "${API_KEY}" };\n` });

    const plan = await createPlan({ projectRoot: root });
    const steps = plan.steps.filter((s) => s.fixClass === "hardcoded-secret");
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ code: "SECRET_API_KEY", severity: "warning", file: "src/mailer.ts", line: 1 });

    const results = new SecretsToEnvFixer().propose(steps, { projectRoot: root, choices: new Map() });
    const fix = results.flatMap((r) => (r.kind === "fix" ? [r.fix] : []))[0];
    expect(fix).toBeDefined();
    if (fix === undefined) return;

    const source = fix.edits.find((e) => e.file === "src/mailer.ts")?.content ?? "";
    expect(source).toContain('host: "smtp.internal", apiKey: process.env.API_KEY');
    expect(source).not.toContain(API_KEY);
    expect(fix.edits.find((e) => e.file === ".env.example")?.content).toContain("API_KEY=\n");
    expect(JSON.stringify([fix.title, fix.warnings, fix.resolves, fix.id])).not.toContain(API_KEY);
    expect((await verifyFix(root, fix)).accepted).toBe(true);
  });

  test("a quoted key is moved too: only its value is replaced and the name comes from the key", async () => {
    const root = project({ "src/cfg.ts": `export const cfg = { "client_secret": "${API_KEY}" };\n` });
    const plan = await createPlan({ projectRoot: root });
    const steps = plan.steps.filter((s) => s.fixClass === "hardcoded-secret");
    const fix = new SecretsToEnvFixer().propose(steps, { projectRoot: root, choices: new Map() }).flatMap((r) => (r.kind === "fix" ? [r.fix] : []))[0];
    expect(fix).toBeDefined();
    if (fix === undefined) return;
    const source = fix.edits.find((e) => e.file === "src/cfg.ts")?.content ?? "";
    expect(source).toContain('"client_secret": process.env.CLIENT_SECRET');
    expect(source).not.toContain(API_KEY);
    expect((await verifyFix(root, fix)).accepted).toBe(true);
  });

  test("a Bearer token in a header stays a manual step and the file is not edited", async () => {
    const root = project({ "src/http.ts": `export const headers = { Authorization: "Bearer ${BEARER}" };\n` });
    const plan = await createPlan({ projectRoot: root });
    const step = plan.steps.find((s) => s.code === "SECRET_BEARER_TOKEN");
    expect(step).toMatchObject({ fixClass: "manual", autoFixable: false });
    expect(plan.steps.filter((s) => s.fixClass === "hardcoded-secret")).toEqual([]);
  });

  test("a secret in a spec file or a tests folder is reported but stays manual", async () => {
    const root = project({
      "tests/a.spec.ts": `export const apiKey = "${STRIPE}";\n`,
      "packages/x/tests/b.ts": `export const apiKey = "${STRIPE}Z";\n`,
      "src/c.test.ts": `export const apiKey = "${API_KEY}";\n`,
    });
    const plan = await createPlan({ projectRoot: root });
    const secrets = plan.steps.filter((s) => s.module === "secret-guard");
    // The advisory secret-named match in src/c.test.ts is skipped in a test path; the two strong matches are warnings and manual.
    expect(secrets.map((s) => `${s.file}:${s.fixClass}:${s.severity}`).sort()).toEqual(["packages/x/tests/b.ts:manual:warning", "tests/a.spec.ts:manual:warning"]);
  });
});
