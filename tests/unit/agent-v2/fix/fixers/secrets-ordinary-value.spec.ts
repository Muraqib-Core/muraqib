import { afterEach, describe, expect, test } from "vitest";
import { ordinaryValueReason, SecretsToEnvFixer } from "../../../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

// Built from pieces so the repository's own secret scan does not flag this test file.
const RANDOM_KEY = ["q7Zk", "P2mX", "9vLb", "T4rN", "w8Jd", "H5sC", "y3Fg", "A6uE"].join("");
const MIXED_PASSWORD = ["Hunter2", "Passw0rd", "xyz"].join("");

describe("ordinaryValueReason (table)", () => {
  const manual: ReadonlyArray<readonly [string, string, string | undefined]> = [
    ["password", "forgot-password", "FORGOT_PASSWORD"],
    ["password", "reset-password", "RESET_PASSWORD"],
    ["password", "String", "password"],
    ["password", "Number", "password"],
    ["password", "Boolean", "pwd"],
    ["password", "change_password", undefined],
    ["password", "Enter your password", "label"],
    ["password", "password", "password"],
    ["password", "mypassword1", "password"],
    ["password", "secret-key", "secretKey"],
  ];
  test.each(manual)("%s %j assigned to %s is left manual", (type, inner, key) => {
    expect(ordinaryValueReason(type as "password", inner, key)).toMatch(/not a credential/);
  });

  const fixed: ReadonlyArray<readonly [string, string, string | undefined]> = [
    ["password", MIXED_PASSWORD, "adminPassword"],
    ["password", "IamUsedForTesting", "testingPassword"],
    ["password", "correct-horse-battery-9", "password"],
    ["password", RANDOM_KEY, "apiKey"],
    ["api_key", RANDOM_KEY, "apiKey"],
    ["api_key", "forgot-password", "FORGOT_PASSWORD"],
    ["password", ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_"), "password"],
    ["password", ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_"), "password"],
  ];
  test.each(fixed)("%s %j assigned to %s is still fixable", (type, inner, key) => {
    expect(ordinaryValueReason(type as "password", inner, key)).toBeUndefined();
  });
});

describe("the screen in the plan and in propose", () => {
  test("an ordinary word is manual with the reason on the step; a real password is still fixed", async () => {
    const root = makeTmpProject("agent-v2-ordinary-");
    roots.push(root);
    writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
    writeProjectFile(root, "src/routes.ts", `export const ROUTES = {\n  RESET_PASSWORD: "reset-password",\n};\n`);
    writeProjectFile(root, "src/admin.ts", `export const adminPassword = "${MIXED_PASSWORD}";\n`);

    const plan = await createPlan({ projectRoot: root });
    const secret = plan.steps.filter((s) => s.fixClass === "hardcoded-secret" || s.module === "secret-guard");
    const routes = secret.find((s) => s.file === "src/routes.ts");
    const admin = secret.find((s) => s.file === "src/admin.ts");
    expect(routes?.autoFixable).toBe(false);
    expect(JSON.stringify(routes?.reasons)).toContain("not a credential");
    expect(admin?.autoFixable).toBe(true);
    if (routes === undefined) return;

    const results = new SecretsToEnvFixer().propose([routes], { projectRoot: root, choices: new Map() });
    expect(results[0]?.kind).toBe("skip");
  });
});
