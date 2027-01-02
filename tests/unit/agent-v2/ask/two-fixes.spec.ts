import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { AskTools } from "../../../../src/agent-v2/ask/tools.js";
import { put } from "../fix/helpers.js";
import { gitProject } from "./project.js";

const TIMEOUT = 180_000;

describe("two approved fixes in one run", () => {
  test("the second is applied on the same branch and both are judged", async () => {
    const root = gitProject({ typescript: true, test: "node -e 0" });
    put(root, "src/b.ts", "async function h(): Promise<void> {}\nexport async function i(): Promise<void> {\n  h();\n}\n");
    execFileSync("git", ["add", "-A"], { cwd: root });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "b"], { cwd: root });
    const tools = new AskTools({ projectRoot: root, approve: async () => true });
    const { findings } = (await tools.run("audit", {})) as { findings: { issueId: string; autoFixable: boolean; file?: string }[] };
    for (const file of ["src/a.ts", "src/b.ts"]) {
      const { proposalId } = await tools.run("propose_fix", { issueId: findings.find((f) => f.autoFixable && f.file === file)?.issueId });
      await tools.run("apply_fix", { proposalId });
    }
    expect(readFileSync(join(root, "src/a.ts"), "utf-8")).toContain("await f()");
    expect(readFileSync(join(root, "src/b.ts"), "utf-8")).toContain("await h()");
    expect((await tools.report()).map((e) => e.state)).toEqual(["verified", "verified"]);
  }, TIMEOUT);

  test("tests that fail after the second fix withdraw the first one's verified", async () => {
    const both = "const r = require('fs').readFileSync; process.exit(r('src/a.ts', 'utf8').includes('await f') && r('src/b.ts', 'utf8').includes('await h') ? 1 : 0)";
    const root = gitProject({ typescript: true, test: "node check.cjs" });
    put(root, "check.cjs", both);
    put(root, "src/b.ts", "async function h(): Promise<void> {}\nexport async function i(): Promise<void> {\n  h();\n}\n");
    execFileSync("git", ["add", "-A"], { cwd: root });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "b"], { cwd: root });
    const tools = new AskTools({ projectRoot: root, approve: async () => true });
    const { findings } = (await tools.run("audit", {})) as { findings: { issueId: string; autoFixable: boolean; file?: string }[] };
    // Both are proposed before either is applied, so each passes alone.
    const ids: unknown[] = [];
    for (const file of ["src/a.ts", "src/b.ts"]) ids.push((await tools.run("propose_fix", { issueId: findings.find((f) => f.autoFixable && f.file === file)?.issueId })).proposalId);
    for (const proposalId of ids) await tools.run("apply_fix", { proposalId }).catch(() => undefined);
    const report = await tools.report();
    expect(report.map((e) => e.state)).not.toContain("verified");
  }, TIMEOUT);
});
