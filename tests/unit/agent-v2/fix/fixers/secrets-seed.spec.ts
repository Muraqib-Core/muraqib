import { afterEach, describe, expect, test } from "vitest";
import { SecretsToEnvFixer } from "../../../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import type { FixerResult } from "../../../../../src/agent-v2/fix/types.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

const PW = (n: number): string => ["Admin", `${n}Passw0rd`].join("_");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

const users = [1, 2].map((n) => `const u${n} = {\n  "userName": "user${n}",\n  "password": "${PW(n)}"\n};\n`).join("");

function project(files: Record<string, string>, pkg: Record<string, unknown> = {}): string {
  const root = makeTmpProject("agent-v2-seed-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0", ...pkg }));
  Object.entries(files).forEach(([file, content]) => writeProjectFile(root, file, content));
  return root;
}

async function run(root: string): Promise<{ results: FixerResult[]; reasons: string }> {
  const plan = await createPlan({ projectRoot: root });
  const steps = plan.steps.filter((s) => s.code.startsWith("SECRET_"));
  const results = new SecretsToEnvFixer().propose(steps, { projectRoot: root, choices: new Map() });
  return { results, reasons: steps.map((s) => s.reasons.join(" ")).join("\n") };
}

const titles = (results: FixerResult[]): string[] => results.flatMap((r) => (r.kind === "fix" ? [r.fix.title.split("process.env.")[1] ?? ""] : []));

describe("seed scripts", () => {
  test("a reset script that loads no .env file stays manual, even when docker-compose runs it", async () => {
    const root = project({ "artifacts/db-reset.js": users, "docker-compose.yml": "services:\n  web:\n    build: .\n    command: node artifacts/db-reset.js\n" }, { dependencies: { dotenv: "^16.0.0" } });
    const { results, reasons } = await run(root);
    expect(titles(results)).toEqual([]);
    expect(results.map((r) => r.kind)).toEqual(["skip", "skip"]);
    expect(reasons).toContain("seed or reset script that loads no .env file");
  });

  test("a package.json seed task marks the file it runs", async () => {
    const { results } = await run(project({ "scripts/load.js": users }, { scripts: { "db:seed": "node scripts/load.js" } }));
    expect(titles(results)).toEqual([]);
  });

  test("a script that loads .env itself is fixed, and the variables say whose password it is", async () => {
    const { results } = await run(project({ "artifacts/db-reset.js": `require("dotenv").config();\n${users}` }));
    expect(titles(results)).toEqual(["USER1_PASSWORD", "USER2_PASSWORD"]);
  });
});

describe("outside seed scripts", () => {
  test("the enclosing object names the variable, and a project with no loader is warned", async () => {
    const { results } = await run(project({ "src/config.js": `module.exports = {\n  database: {\n    password: "${PW(1)}"\n  }\n};\n` }));
    expect(titles(results)).toEqual(["DATABASE_PASSWORD"]);
    expect(results.flatMap((r) => (r.kind === "fix" ? r.fix.warnings : [])).join(" ")).toContain("No .env loader was found");
  });

  test("no loader warning when a dependency loads .env", async () => {
    const { results } = await run(project({ "src/config.js": `const password = "${PW(1)}";\n` }, { dependencies: { dotenv: "^16.0.0" } }));
    expect(results.flatMap((r) => (r.kind === "fix" ? r.fix.warnings : [])).join(" ")).not.toContain("No .env loader");
  });
});

describe("the test layer and a secret fix in propose mode", () => {
  test("passing tests do not count for a fix that was never applied to the copy they ran on", async () => {
    const root = project({ "src/config.js": `const password = "${PW(1)}";\nmodule.exports = password;\n` }, { scripts: { test: "node -e 0" } });
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    const secret = result.outcomes.find((o) => o.fix.removesSecret);
    expect(secret?.checks?.tests).toEqual({ status: "skipped", reason: "a secret fix is not applied to the copy the tests run on" });
  });
});
