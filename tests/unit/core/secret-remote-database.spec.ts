import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../../../src/cli/index.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue, AuditResult } from "../../../src/core/types.js";
import { applyBaseline, buildBaseline } from "../../../src/orchestrator/baseline.js";
import { DEFAULT_FIXERS } from "../../../src/agent-v2/fix/registry.js";
import { isPublicHostname } from "../../../src/utils/local-host.js";

/** A new password for every use: letters, digits and a symbol. Never put it in an assertion that prints its operands. */
const password = (): string => `Kq${randomBytes(6).toString("hex")}-7`;
const REMOTE = "db.shop-prod.net";
const url = (host: string, scheme = "postgres", secret = password()): string => `${scheme}://app:${secret}@${host}/app`;

describe("isPublicHostname", () => {
  it.each(["db.shop-prod.net", "x.abc.eu-west-1.rds.amazonaws.com", "cluster0.ab1.mongodb.net", "db.shop.io.", "8.8.8.8", "172.32.0.1", "100.128.0.1", "[2a00:1450:4001::1]", "myapp.shop.io"])(
    "accepts %s",
    (host) => expect(isPublicHostname(host)).toBe(true)
  );
  it.each([
    "", "localhost", "api.localhost", "127.0.0.1", "0.0.0.0", "::1", "host.docker.internal", "10.1.2.3", "172.16.0.1", "172.31.9.9", "192.168.1.4", "169.254.1.1",
    "100.64.0.1", "192.0.2.1", "203.0.113.9", "224.0.0.1", "300.1.1.1", "1.2.3", "fd00::1", "fe80::1", "2001:db8::1", "db", "postgres", "db.local", "db.internal", "nas.lan",
    "db.test", "db.default.svc", "postgres.default", "example.com", "db.example.com", "your-server.com", "db.your-company.com", "my-db.io", "<host>", "${HOST}", "a..b.com",
  ])("rejects %s", (host) => expect(isPublicHostname(host)).toBe(false));
});

describe("SecretGuard and passwords of remote databases", () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-remote-db-"));
    write("package.json", "{}");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(project, { recursive: true, force: true });
  });

  function write(file: string, content: string): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  const audit = (ci = false): Promise<AuditResult> => SecretGuard.forProject({ projectRoot: project, ci }).run();
  const severities = async (file: string, content: string): Promise<string[]> => {
    write(file, content);
    return (await audit()).issues.map((issue) => `${issue.code}:${issue.severity}`);
  };
  const CRITICAL_URL = ["SECRET_URL_CREDENTIAL:critical"];
  const WARNING_URL = ["SECRET_URL_CREDENTIAL:warning"];

  describe("connection URLs", () => {
    it.each(["postgres", "postgresql", "postgresql+psycopg2", "mysql", "mariadb", "mongodb", "mongodb+srv", "redis", "rediss", "mssql", "sqlserver"])("are critical for %s", async (scheme) => {
      expect(await severities("src/db.ts", `connect("${url(REMOTE, scheme)}");\n`)).toEqual(CRITICAL_URL);
    });

    it.each([`${REMOTE}:5432`, "52.10.20.30:5432", "[2a00:1450:4001::1]:5432", `localhost:27017,${REMOTE}:27017`])("are critical for the host %s", async (host) => {
      expect(await severities("src/db.ts", `connect("${url(host)}");\n`)).toEqual(CRITICAL_URL);
    });

    it("are critical in YAML and JSON", async () => {
      expect(await severities("config/app.yaml", `db:\n  url: ${url(REMOTE)}\n`)).toEqual(CRITICAL_URL);
      fs.rmSync(path.join(project, "config"), { recursive: true });
      expect(await severities("config.json", JSON.stringify({ db: url(REMOTE) }))).toEqual(CRITICAL_URL);
    });

    it.each(["localhost:5432", "127.0.0.1", "10.0.0.5:5432", "192.168.1.2", "db:5432", "postgres", "host.docker.internal", "db.internal", "db.example.com", "localhost,db"])(
      "stay a warning for the host %s",
      async (host) => expect(await severities("src/db.ts", `connect("${url(host)}");\n`)).toEqual(WARNING_URL)
    );

    it.each(["monkey", "short1!", "onlyletters", "1234567890", "password123", "Admin-2024", "test-1234567", "example-db-99"])("stay a warning for the password %s", async (secret) => {
      expect(await severities("src/db.ts", `connect("${url(REMOTE, "postgres", secret)}");\n`)).toEqual(WARNING_URL);
    });

    it("stay a warning for other services", async () => {
      expect(await severities("src/a.ts", `fetch("${url(REMOTE, "https")}");\nconnect("${url(REMOTE, "amqp")}");\n`)).toEqual([...WARNING_URL, ...WARNING_URL]);
    });

    it.each([
      ["an environment variable", `connect(\`postgres://app:\${process.env.DB_PASS}@${REMOTE}/app\`);`],
      ["a placeholder", `connect("postgres://app:<password>@${REMOTE}/app");`],
      ["a phrase to fill in", `connect("postgres://app:your-password-1@${REMOTE}/app");`],
      ["a default", `connect("postgres://app:changeme@${REMOTE}/app");`],
      ["a comment", `// connect("${url(REMOTE)}");`],
    ])("stay silent for %s", async (_name, line) => {
      expect(await severities("src/db.ts", `${line}\n`)).toEqual([]);
    });

    it.each(["tests/db.ts", "src/db.test.ts", "examples/db.ts", "prisma/seed.ts", "docs/setup.md", "README.md"])("stay silent in %s", async (file) => {
      expect(await severities(file, `connect("${url(REMOTE)}");\n`)).toEqual([]);
    });

    it("are one finding at the remote host when the same user and password are also used locally", async () => {
      const secret = password();
      write("src/db.ts", `const a = "${url("localhost", "postgres", secret)}";\nconst b = "${url(REMOTE, "postgres", secret)}";\nconst c = "${url("db.other.io", "postgres", secret)}";\n`);
      const { issues } = await audit();
      expect(issues.map((issue) => [issue.severity, issue.location?.line])).toEqual([["critical", 2]]);
    });

    it("do not touch the critical DATABASE_URL and DB_PASSWORD findings", async () => {
      expect(await severities("src/db.ts", `const DATABASE_URL = "${url("10.0.0.5")}";\n`)).toEqual(["SECRET_DB_CREDENTIAL:critical"]);
    });
  });

  describe("configuration objects", () => {
    const CRITICAL = ["SECRET_PASSWORD:critical"];
    const WARNING = ["SECRET_PASSWORD:warning"];
    const config = (before: string, extra = "", host = `"${REMOTE}"`, secret = password()): string => `${before}{\n  host: ${host},\n  user: "app",${extra}\n  password: "${secret}",\n});\n`;

    it.each([
      ["createPool", "const c = createPool(", ""],
      ["new Pool", "const c = new Pool(", ""],
      ["a database key", "export default defineConfig(", '\n  database: "shop",'],
      ["a dialect", "init(", '\n  dialect: "mysql",'],
      ["a type", "init(", '\n  type: "postgres",'],
    ])("are critical with %s", async (_name, before, extra) => {
      expect(await severities("src/db.ts", config(before, extra))).toEqual(CRITICAL);
    });

    it("are critical in JSON", async () => {
      expect(await severities("ormconfig.json", JSON.stringify({ type: "postgres", host: REMOTE, password: password() }, null, 2))).toEqual(CRITICAL);
    });

    it("are critical for a URL under a password key", async () => {
      expect(await severities("src/db.ts", `const c = { password: "${url(REMOTE)}" };\n`)).toEqual(CRITICAL);
    });

    it.each([
      ["mail settings", config("createTransport(")],
      ["an SSH client", config("new Client(")],
      ["a local host", config("createPool(", "", '"localhost"')],
      ["a Docker service", config("createPool(", "", '"db"')],
      ["a host from the environment", config("createPool(", "", `process.env.DB_HOST ?? "${REMOTE}"`)],
      ["a weak password", config("createPool(", "", undefined, "monkeys")],
      ["a host in a comment", config("createPool(", `\n  // host: "${REMOTE}",`, "HOST")],
      ["a host in a nested object", `createPool({ replica: { host: "${REMOTE}" }, password: "${password()}" });\n`],
      ["a host outside the object", `const a = { host: "${REMOTE}", database: "x" };\nconst b = { password: "${password()}" };\n`],
      ["another password field", `createPool({ host: "${REMOTE}", resetPassword: "${password()}" });\n`],
      ["no object", `const host = "${REMOTE}";\nconst password = "${password()}";\n`],
    ])("stay a warning for %s", async (_name, content) => {
      expect(await severities("src/db.ts", content)).toEqual(WARNING);
    });
  });

  describe("suppression, baselines and exit codes", () => {
    const line = (secret: string, marker = ""): string => `connect("${url(REMOTE, "postgres", secret)}");${marker}\n`;
    const MARKER = " // muraqib-ignore-secret";

    it("lets the marker silence it locally but not in CI", async () => {
      write("src/db.ts", line(password(), MARKER));
      write("src/pool.ts", `createPool({\n  host: "${REMOTE}",\n  password: "${password()}",${MARKER}\n});\n`);
      expect((await audit(false)).issues.map((issue) => issue.severity)).toEqual(["info", "info"]);
      expect((await audit(true)).issues.map((issue) => issue.severity)).toEqual(["critical", "critical"]);
    });

    it("stays accepted by a baseline that recorded it as a warning, until the password changes", async () => {
      write("src/db.ts", line(password()));
      const today = await audit(true);
      const asWarning: AuditIssue[] = today.issues.map((issue) => ({ ...issue, severity: "warning", title: "Possible secret" }));
      const recorded = buildBaseline(project, [{ ...today, issues: asWarning }]);
      const left = (result: AuditResult): number => applyBaseline(project, [result], recorded).results.flatMap((r) => r.issues).length;
      expect(today.issues.map((issue) => issue.severity)).toEqual(["critical"]);
      expect(left(today)).toBe(0);
      write("src/db.ts", line(password()));
      expect(left(await audit(true))).toBe(1);
    });

    it("fails the CLI run, passes with a baseline in CI, and never prints the password", async () => {
      const secret = password();
      write("src/db.ts", line(secret));
      vi.stubEnv("CI", "1");
      const output: string[] = [];
      vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void output.push(args.join(" ")));
      vi.spyOn(process.stdout, "write").mockImplementation((chunk) => output.push(String(chunk)) > 0);
      const run = (...args: string[]): Promise<number> => runCli(["audit", "-p", project, "--no-interactive", "--modules", "secret-guard", ...args]);
      try {
        expect(await run()).toBe(1);
        expect(await run("--json")).toBe(1);
        expect(await run("--update-baseline")).toBe(0);
        expect(await run("--baseline", ".muraqib-baseline.json")).toBe(0);
        write("src/db.ts", `connect("${url("localhost")}");\n`);
        expect(await run()).toBe(0);
      } finally {
        vi.unstubAllEnvs();
      }
      const text = output.join("\n") + fs.readFileSync(path.join(project, ".muraqib-baseline.json"), "utf8");
      expect(text.length).toBeGreaterThan(0);
      expect(text.includes(secret)).toBe(false);
    });
  });

  it("blocks a staged URL in the pre-commit scope, but not in tests, comments and docs", async () => {
    const scan = async (file: string, text: string): Promise<string[]> =>
      (await new SecretGuard({ targets: [{ file, lines: [{ line: 1, text }] }] }).run()).issues.map((issue) => issue.severity);
    const code = `connect("${url(REMOTE)}");`;
    expect(await scan("src/db.ts", code)).toEqual(["critical"]);
    expect(await scan("src/db.ts", `connect("${url("db")}");`)).toEqual(["warning"]);
    expect(await scan("src/db.ts", `  // ${code}`)).toEqual(["warning"]);
    expect(await scan("tests/db.ts", code)).toEqual(["warning"]);
    expect(await scan("README.md", code)).toEqual(["warning"]);
  });

  it("leaves a URL finding to a person in muraqib-agent", async () => {
    write("src/db.ts", `connect("${url(REMOTE)}");\n`);
    for (const issue of (await audit()).issues) {
      const agentIssue = { id: "x", module: "secret-guard", code: issue.code, severity: issue.severity, title: issue.title, message: issue.message, file: "src/db.ts", tags: issue.tags };
      expect(DEFAULT_FIXERS.filter((fixer) => fixer.handles(agentIssue)).length).toBe(0);
    }
  });

  it("stays fast on a file with thousands of password properties", async () => {
    write("src/big.ts", `export const a = [\n${`  { host: "${REMOTE}", password: "${password()}" },\n`.repeat(1500)}${Array.from({ length: 1500 }, () => `  { host: "${REMOTE}", password: "${password()}" },`).join("\n")}\n];\n`);
    const start = performance.now();
    await audit();
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});
