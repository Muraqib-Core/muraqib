import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../../../src/cli/index.js";
import { detectSecretsInEnv, findSecrets, maskSecret } from "../../../src/core/secret-detector.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditResult } from "../../../src/core/types.js";
import { renderPreCommitReport } from "../../../src/hooks/run.js";
import { applyBaseline, buildBaseline, type BaselineFile } from "../../../src/orchestrator/baseline.js";

/**
 * A new password for every test. Its start and its end are unusual enough to be searched for on their own. Compare with
 * `includes(...)` and a boolean, so a failing test does not print it.
 */
const password = (): string => `~Q${randomBytes(9).toString("hex")}^Z`;
const EDGE = 2;
const leaks = (text: string, secret: string): boolean => [secret, secret.slice(0, EDGE), secret.slice(-EDGE)].some((part) => text.includes(part));

/** One line per rule that reports an assigned value. */
const SHAPES: ReadonlyArray<[string, (secret: string) => string]> = [
  ["a password", (secret) => `const c = { password: "${secret}" };`],
  ["a URL", (secret) => `connect("postgres://app:${secret}@db.shop-prod.net/app");`],
  ["DB_PASSWORD", (secret) => `const DB_PASSWORD = "${secret}";`],
  ["DATABASE_URL", (secret) => `const DATABASE_URL = "postgres://app:${secret}@db.shop-prod.net/app";`],
  ["a webhook secret", (secret) => `const webhook_secret = "${secret}";`],
  ["an OAuth token", (secret) => `const oauth_token = "${secret}";`],
  ["Basic credentials", (secret) => `const h = btoa("app:${secret}");`],
];

describe("assigned secret values are never shown", () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-hidden-"));
    fs.mkdirSync(path.join(project, "src"));
    fs.writeFileSync(path.join(project, "package.json"), "{}");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(project, { recursive: true, force: true });
  });

  const write = (text: string): void => fs.writeFileSync(path.join(project, "src/a.ts"), text);
  const audit = (): Promise<AuditResult> => SecretGuard.forProject({ projectRoot: project, ci: false }).run();

  it.each(SHAPES)("in findings, the hook and baselines: %s", async (_name, line) => {
    const secret = password();
    write(`${line(secret)}\n`);
    const result = await audit();
    const hook = await new SecretGuard({ targets: [{ file: "src/a.ts", lines: [{ line: 1, text: line(secret) }] }] }).run();
    expect(result.issues.length).toBeGreaterThan(0);
    expect(hook.issues.length).toBeGreaterThan(0);
    expect(result.issues.every((issue) => issue.message.includes("(********) at src/a.ts:1"))).toBe(true);
    expect(leaks(JSON.stringify([result, buildBaseline(project, [result])]), secret)).toBe(false);
    expect(leaks(renderPreCommitReport(hook).join("\n"), secret)).toBe(false);
  });

  it("in the environment scan", () => {
    const secret = password();
    expect(leaks(JSON.stringify(detectSecretsInEnv({ DB_PASSWORD: secret })), secret)).toBe(false);
  });

  it.each(["text", "json", "html", "markdown", "sarif", "csv"])("in the %s report", async (format) => {
    const secrets = SHAPES.map(() => password());
    write(SHAPES.map(([, line], i) => line(secrets[i] ?? "")).join("\n"));
    const output: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void output.push(args.join(" ")));
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => output.push(String(chunk)) > 0);
    const file = path.join(project, "report.out");
    expect(await runCli(["audit", "-p", project, "--no-interactive", "--modules", "secret-guard", "--format", format, "--output", file])).toBe(1);
    const text = output.join("\n") + (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
    expect(text.includes("src/a.ts")).toBe(true);
    // The edges are too short to look for in a whole report with styles and scripts; four characters are not.
    expect(secrets.some((secret) => [secret, secret.slice(0, 4), secret.slice(-4)].some((part) => text.includes(part)))).toBe(false);
  });

  it("still shows the edges of a token, which name its kind", () => {
    const token = `ghp_${"aB3".repeat(12)}`;
    expect(findSecrets(token)[0]?.pattern).toBe(maskSecret(token));
  });

  describe("baselines written before values were hidden", () => {
    /** The baseline an older release wrote: the message holds the edges of the matched text. */
    const olderBaseline = (result: AuditResult, matched: string, withHash: boolean): BaselineFile => {
      const issues = result.issues.map((issue) => ({ ...issue, message: issue.message.replace("********", () => maskSecret(matched)) }));
      const baseline = buildBaseline(project, [{ ...result, issues }]);
      if (!withHash) for (const entry of baseline.entries) delete entry.contentHash;
      return baseline;
    };
    const remaining = (result: AuditResult, baseline: BaselineFile): number => applyBaseline(project, [result], baseline).results.flatMap((r) => r.issues).length;

    it.each([true, false])("still accept the same password, and only that one (content hash: %s)", async (withHash) => {
      const secret = password();
      write(`const c = { password: "${secret}" };\n`);
      const baseline = olderBaseline(await audit(), `password: "${secret}"`, withHash);
      expect(baseline.entries[0]?.message.includes("********) at")).toBe(false);
      expect(remaining(await audit(), baseline)).toBe(0);
      write(`const c = { password: "${password().slice(0, -1)}!" };\n`);
      expect(remaining(await audit(), baseline)).toBe(1);
    });

    it("accept a long password whose stars were cut", async () => {
      const secret = `${password()}${password()}${password()}`;
      write(`const c = { password: "${secret}" };\n`);
      expect(remaining(await audit(), olderBaseline(await audit(), `password: "${secret}"`, false))).toBe(0);
    });

    it("accept one finding per entry", async () => {
      const secret = password();
      write(`const c = { password: "${secret}" };\n`);
      const baseline = olderBaseline(await audit(), `password: "${secret}"`, true);
      write(`const c = { password: "${secret}" };\nconst d = { password: "${password()}" };\n`);
      expect(remaining(await audit(), baseline)).toBe(1);
    });
  });
});
