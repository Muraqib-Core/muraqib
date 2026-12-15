import { afterEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import { SecretsToEnvFixer } from "../../../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import type { FixerResult, ProposedFix } from "../../../../../src/agent-v2/fix/types.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

vi.setConfig({ testTimeout: 120_000 });

const GITHUB = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
const STRIPE = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_");
const JWT = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dBjftJeZ4CVPmB92K27uhbUJU1p1r"].join(".");
const GENERIC = "abcDEF1234567890abcDEF1234567890xyz";
const roots: string[] = [];

function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-bearer-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  for (const [file, content] of Object.entries(files)) writeProjectFile(root, file, content);
  return root;
}
afterEach(() => roots.splice(0).forEach(removeProject));

async function propose(root: string): Promise<FixerResult[]> {
  const plan = await createPlan({ projectRoot: root });
  return new SecretsToEnvFixer().propose(plan.steps.filter((s) => s.fixClass === "hardcoded-secret"), { projectRoot: root, choices: new Map() });
}
const fixes = (results: FixerResult[]): ProposedFix[] => results.flatMap((r) => (r.kind === "fix" ? [r.fix] : []));
const skips = (results: FixerResult[]): string[] => results.flatMap((r) => (r.kind === "skip" ? [r.reason] : []));
function content(fix: ProposedFix, file: string): string {
  const found = fix.edits.find((e) => e.file === file);
  if (found === undefined) throw new Error(`no edit for ${file}`);
  return found.content;
}

describe("a Bearer literal keeps its prefix", () => {
  test("a GitHub token under Authorization becomes a template named after the token format", async () => {
    const root = project({ "src/a.ts": `export const h = { Authorization: "Bearer ${GITHUB}" };\n` });
    const [fix] = fixes(await propose(root));
    expect(fix?.title).toBe('Move secret in src/a.ts:1 to process.env.GITHUB_TOKEN (keeps the "Bearer " prefix)');
    expect(content(fix as ProposedFix, "src/a.ts")).toBe("export const h = { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` };\n");
    expect(content(fix as ProposedFix, ".env.example")).toContain("GITHUB_TOKEN=\n");
    expect(JSON.stringify(fix?.edits)).not.toContain(GITHUB);
  });

  test("a Stripe key is named STRIPE_SECRET_KEY even when the enclosing key says something else", async () => {
    const root = project({ "src/a.ts": `export const billingAuth = "Bearer ${STRIPE}";\n` });
    const [fix] = fixes(await propose(root));
    expect(content(fix as ProposedFix, "src/a.ts")).toContain("`Bearer ${process.env.STRIPE_SECRET_KEY}`");
  });

  test("a format with no specific name uses the enclosing key, else AUTHORIZATION_TOKEN", async () => {
    const root = project({
      "src/a.ts": `export const partnerAuth = "Bearer ${JWT}";\n`,
      "src/b.ts": `export const h = { Authorization: "Bearer ${JWT.replace("dBjf", "eBjf")}" };\n`,
    });
    const results = fixes(await propose(root));
    const byFile = (file: string): string => results.map((f) => (f.edits.some((e) => e.file === file) ? content(f, file) : "")).join("");
    expect(byFile("src/a.ts")).toBe("export const partnerAuth = `Bearer ${process.env.PARTNER_AUTH}`;\n");
    expect(byFile("src/b.ts")).toBe("export const h = { Authorization: `Bearer ${process.env.AUTHORIZATION_TOKEN}` };\n");
  });

  test("the scheme word is kept exactly as written", async () => {
    const root = project({ "src/a.ts": `export const h = { Authorization: "bearer ${GITHUB}" };\n` });
    const [fix] = fixes(await propose(root));
    expect(content(fix as ProposedFix, "src/a.ts")).toContain("`bearer ${process.env.GITHUB_TOKEN}`");
  });

  test("it warns that the variable holds the token only and that a missing one makes 'Bearer undefined'", async () => {
    const root = project({ "src/a.ts": `export const h = { Authorization: "Bearer ${GITHUB}" };\n` });
    const [fix] = fixes(await propose(root));
    expect(fix?.removesSecret).toBe(true);
    expect(fix?.warnings.join("\n")).toContain('Set GITHUB_TOKEN to the token only, without "Bearer "');
    expect(fix?.warnings.join("\n")).toContain('"Bearer undefined"');
    expect(fix?.warnings.join("\n")).toContain("Rotate this credential");
  });

  test("CRLF files keep their line endings", async () => {
    const root = project({ "src/a.ts": `export const h = {\r\n  Authorization: "Bearer ${GITHUB}",\r\n};\r\n` });
    const [fix] = fixes(await propose(root));
    expect(content(fix as ProposedFix, "src/a.ts")).toBe("export const h = {\r\n  Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,\r\n};\r\n");
  });

  test("the fix passes the verification gate and leaves no token in the project", async () => {
    const root = project({ "src/a.ts": `export const h = { Authorization: "Bearer ${GITHUB}" };\n` });
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(result.outcomes.map((o) => o.status)).toEqual(["applied"]);
    expect(result.issuesAfter).toBeLessThan(result.issuesBefore ?? 0);
  });
});

describe("every other shape stays manual and never drops a prefix", () => {
  test("another scheme with a known token is skipped with the reason", async () => {
    const root = project({ "src/a.ts": `export const h = { Authorization: "Token ${GITHUB}" };\n` });
    const results = await propose(root);
    expect(fixes(results)).toEqual([]);
    expect(skips(results).join("\n")).toContain('the literal starts with "Token "');
  });

  test("a Bearer token in no known format is still left to the person (SECRET_BEARER_TOKEN is manual)", async () => {
    const root = project({ "src/a.ts": `export const h = { Authorization: "Bearer ${GENERIC}" };\n` });
    const plan = await createPlan({ projectRoot: root });
    expect(plan.steps.filter((s) => s.fixClass === "hardcoded-secret")).toEqual([]);
    expect(plan.steps.some((s) => s.code === "SECRET_BEARER_TOKEN" && s.fixClass === "manual")).toBe(true);
  });

  test("a Basic credential is not touched", async () => {
    const basic = Buffer.from("svc:Zq8vK2mNx9Rt").toString("base64");
    const root = project({ "src/a.ts": `export const h = { Authorization: "Basic ${basic}" };\n` });
    const plan = await createPlan({ projectRoot: root });
    expect(plan.steps.filter((s) => s.fixClass === "hardcoded-secret")).toEqual([]);
  });

  test("a JSX attribute value is in a .tsx file: client-side code, so the plan keeps it manual and says why", async () => {
    const root = project({ "src/App.tsx": `export const A = () => <Client auth="Bearer ${GITHUB}" />;\n` });
    expect(fixes(await propose(root))).toEqual([]);
    const plan = await createPlan({ projectRoot: root });
    const step = plan.steps.find((s) => s.file === "src/App.tsx" && s.module === "secret-guard");
    expect(step?.fixClass).toBe("manual");
    expect(step?.reasons.join(" ")).toContain("client-side code");
  });

  test("a literal that is just a token (no scheme) still becomes process.env.NAME as before", async () => {
    const root = project({ "src/a.ts": `export const githubToken = "${GITHUB}";\n` });
    const [fix] = fixes(await propose(root));
    expect(content(fix as ProposedFix, "src/a.ts")).toBe("export const githubToken = process.env.GITHUB_TOKEN;\n");
  });
});
