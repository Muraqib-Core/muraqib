import { afterEach, describe, expect, test } from "vitest";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

// Built from pieces so this file never contains a literal that looks like a credential.
const API_KEY = ["Zk3nQ8vT1xLp", "R7bW5mYc2HdE", "9sUaJf4GoN6iVt0q"].join("");
const BCRYPT = ["$2b$10$BUli0c.muyCW1ErNJc3jL", ".vFRFtFJWrT8/GcR4A.sUdCznaXiqFXa"].join("");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

async function classesFor(source: string): Promise<{ fixClass: string; reason: string }[]> {
  const root = makeTmpProject("agent-v2-compared-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  writeProjectFile(root, "src/a.ts", source);
  const plan = await createPlan({ projectRoot: root });
  return plan.steps.filter((s) => s.module === "secret-guard").map((s) => ({ fixClass: s.fixClass, reason: s.reasons.join("; ") }));
}

describe("a secret the fixer must not move", () => {
  test("a password hash used to detect the default password", async () => {
    const steps = await classesFor(
      `const SYSTEM_USER_PASSWORD_HASH = '${BCRYPT}';\nexport const isDefault = (p: string): boolean => p === SYSTEM_USER_PASSWORD_HASH;\n`
    );
    expect(steps).toEqual([{ fixClass: "manual", reason: expect.stringContaining("password hash") }]);
  });

  test.each([
    ["on the left", `export const ok = (k?: string): boolean => API_KEY === k;\n`],
    ["on the right", `export const ok = (k?: string): boolean => k !== API_KEY;\n`],
    ["in timingSafeEqual", `export const ok = (k: Buffer): boolean => timingSafeEqual(k, Buffer.from(API_KEY));\n`],
  ])("a key compared %s", async (_name, use) => {
    const steps = await classesFor(`const API_KEY = "${API_KEY}";\n${use}`);
    expect(steps).toEqual([{ fixClass: "manual", reason: expect.stringContaining("compares this value") }]);
  });

  test("a literal compared inline", async () => {
    const steps = await classesFor(`export const ok = (apiKey?: string): boolean => apiKey === "${API_KEY}";\n`);
    expect(steps.map((s) => s.fixClass)).not.toContain("hardcoded-secret");
  });

  test("a key that is only checked for presence is still moved", async () => {
    const steps = await classesFor(`const API_KEY = "${API_KEY}";\nif (API_KEY !== undefined) send(API_KEY);\n`);
    expect(steps.map((s) => s.fixClass)).toEqual(["hardcoded-secret"]);
  });
});
