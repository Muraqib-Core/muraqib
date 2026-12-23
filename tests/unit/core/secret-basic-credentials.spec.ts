import { afterEach, describe, expect, test } from "vitest";
import { decodeBasicCredentials, parseCredentialPair } from "../../../src/core/basic-credentials.js";
import { findSecrets } from "../../../src/core/secret-detector.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

/** Base64 of a pair, built at run time so no credential-looking literal sits in this file. */
const b64 = (pair: string): string => Buffer.from(pair).toString("base64");
const REAL = "admin:S3cretPassw0rd!";
const types = (text: string): string[] => findSecrets(text, { includeHeuristics: false, ignorePlaceholders: true }).map((m) => m.type);
const basic = (text: string): string[] => types(text).filter((t) => t === "basic_auth");

describe("decodeBasicCredentials and parseCredentialPair", () => {
  test.each([
    ["a real pair", "admin:S3cretPassw0rd!", { user: "admin", password: "S3cretPassw0rd!" }],
    ["a password with colons", "svc:a:b:c", { user: "svc", password: "a:b:c" }],
    ["a unicode password", "svc:pässwörd1", { user: "svc", password: "pässwörd1" }],
  ])("%s decodes", (_name, pair, expected) => {
    expect(decodeBasicCredentials(b64(pair))).toEqual(expected);
  });

  test.each([
    ["no colon", "adminS3cretPassw0rd"],
    ["empty user", ":S3cretPassw0rd!"],
    ["empty password", "admin:"],
    ["a control character", "admin:pass\u0001word"],
    ["whitespace in the user", "ad min:S3cretPassw0rd!"],
  ])("%s is not a credential", (_name, pair) => {
    expect(decodeBasicCredentials(b64(pair))).toBeUndefined();
    expect(parseCredentialPair(pair)).toBeUndefined();
  });

  test.each(["Authentication", "InvalidBase64", "NotBase64Text!", "####"])("prose or invalid base64 %s fails", (text) => {
    expect(decodeBasicCredentials(text)).toBeUndefined();
  });

  test("a value of more than 512 characters is not decoded", () => {
    expect(decodeBasicCredentials(b64(`admin:${"x1".repeat(400)}`))).toBeUndefined();
  });

  test("invalid UTF-8 is rejected", () => {
    expect(decodeBasicCredentials(Buffer.from([0xff, 0x3a, 0xfe, 0xfd, 0xfc, 0xfb, 0xfa, 0xf9]).toString("base64"))).toBeUndefined();
  });
});

describe("Basic <base64> in text", () => {
  const value = b64(REAL);

  test.each([
    ["a quoted header", `const h = { Authorization: "Basic ${value}" };`],
    ["a single-quoted header", `headers.set('Authorization', 'Basic ${value}');`],
    ["a template header without interpolation", `const h = { Authorization: \`Basic ${value}\` };`],
    ["a quoted key", `{ "Authorization": "Basic ${value}" }`],
    ["a lower-case header name", `{ authorization: "Basic ${value}" }`],
    ["a call argument", `req.setHeader("Authorization", "Basic ${value}");`],
    ["a bare line", `Basic ${value}`],
    ["padding", `"Basic ${b64("ab:cdef1234!")}"`],
    ["tabs between the word and the value", `"Basic\t${value}"`],
    ["a value closed by a comma", `fn("Basic ${value}", 1)`],
    ["a value closed by a parenthesis", `fn("Basic ${value}")`],
  ])("is reported: %s", (_name, text) => {
    expect(basic(text)).toEqual(["basic_auth"]);
  });

  test.each([
    ["an interpolated value", "const h = { Authorization: `Basic ${token}` };"],
    ["an interpolated expression", "`Basic ${Buffer.from(user + ':' + pass).toString('base64')}`"],
    ["a concatenation", `const h = "Basic " + token;`],
    ["a concatenation with a call", `const h = "Basic " + btoa(user + ":" + pass);`],
    ["prose: Missing Basic auth", `throw new Error("Missing Basic auth header");`],
    ["prose: Basic Authentication", `// Basic Authentication Required`],
    ["prose: Basic Streaming Helper", `describe('Basic Streaming Helper', () => {});`],
    ["a value that is not base64 text", `{ Authorization: "Basic InvalidBase64" }`],
    ["a short value", `{ Authorization: "Basic abc123" }`],
    ["a value with no colon after decoding", `{ Authorization: "Basic ${b64("justonetoken1234")}" }`],
    ["an empty password", `{ Authorization: "Basic ${b64("admin:")}" }`],
    ["an empty user", `{ Authorization: "Basic ${b64(":S3cretPassw0rd!")}" }`],
    ["the sample password 'password'", `{ Authorization: "Basic ${b64("user:password")}" }`],
    ["the sample password 'admin'", `{ Authorization: "Basic ${b64("admin:admin")}" }`],
    ["a placeholder password", `{ Authorization: "Basic ${b64("user:changeme")}" }`],
    ["a repeated-character password", `{ Authorization: "Basic ${b64("user:xxxxxxxx")}" }`],
    ["a password equal to the user", `{ Authorization: "Basic ${b64("deploy:Deploy")}" }`],
    ["a longer word run", `"Basic ${"a".repeat(600)}"`],
  ])("is not reported: %s", (_name, text) => {
    expect(basic(text)).toEqual([]);
  });

  test("the match is advisory (never blocking) and never carries the value", () => {
    const [match] = findSecrets(`{ Authorization: "Basic ${value}" }`, { includeHeuristics: false, ignorePlaceholders: true });
    expect(match).toMatchObject({ type: "basic_auth", blocking: false });
    expect(JSON.stringify(match)).not.toContain(value);
  });

  test("one secret is one match: a secret-named key does not report it twice", () => {
    const text = `const apiAuthorization = "Basic ${value}";`;
    expect(findSecrets(text, { includeHeuristics: false, ignorePlaceholders: true })).toHaveLength(1);
  });

  test("a Bearer token and a Basic value on separate lines are two matches", () => {
    const text = `a("Bearer ${"Ab1".repeat(10)}");\nb("Basic ${value}");`;
    expect(types(text).sort()).toEqual(["basic_auth", "bearer_token"]);
  });
});

describe("Basic credentials in SecretGuard", () => {
  const roots: string[] = [];
  const project = (): string => {
    const root = makeTmpProject();
    roots.push(root);
    return root;
  };
  afterEach(() => {
    for (const r of roots.splice(0)) removeProject(r);
  });
  const scan = async (root: string): Promise<AuditIssue[]> => (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
  const header = `export const h = { Authorization: "Basic ${b64(REAL)}" };\n`;

  test("a production file gets one warning with the SECRET_BASIC_AUTH code", async () => {
    const root = project();
    writeProjectFile(root, "src/client.ts", header);
    const issues = await scan(root);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "SECRET_BASIC_AUTH", severity: "warning", location: { file: "src/client.ts", line: 1 } });
    expect(JSON.stringify(issues)).not.toContain(b64(REAL));
  });

  test.each(["tests/client.ts", "src/client.test.ts", "src/client.spec.ts", "examples/client.ts"])("a non-production file (%s) is skipped", async (file) => {
    const root = project();
    writeProjectFile(root, file, header);
    expect(await scan(root)).toEqual([]);
  });

  test("a comment-only line is skipped", async () => {
    const root = project();
    writeProjectFile(root, "src/client.ts", `// Authorization: "Basic ${b64(REAL)}"\nexport const a = 1;\n`);
    expect(await scan(root)).toEqual([]);
  });

  test("the ignore marker on the line lists it as suppressed", async () => {
    const root = project();
    writeProjectFile(root, "src/client.ts", `export const h = { Authorization: "Basic ${b64(REAL)}" }; // muraqib-ignore-secret\n`);
    expect((await scan(root)).map((i) => `${i.code}:${i.severity}`)).toEqual(["SECRET_SUPPRESSED:info"]);
  });

  test("the hook scope reports it too, as an advisory warning", async () => {
    const guard = new SecretGuard({ targets: [{ file: "src/client.ts", lines: [{ line: 7, text: header.trim() }] }] });
    const issues = (await guard.execute()).issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "SECRET_BASIC_AUTH", severity: "warning", location: { file: "src/client.ts", line: 7 } });
  });
});

describe("Buffer.from and btoa that build a Basic credential", () => {
  test.each([
    ["Buffer double quotes", `const t = Buffer.from("admin:S3cretPassw0rd!").toString("base64");`],
    ["Buffer single quotes", `const t = Buffer.from('admin:S3cretPassw0rd!').toString('base64');`],
    ["Buffer with utf8", `const t = Buffer.from("admin:S3cretPassw0rd!", "utf8").toString("base64");`],
    ["Buffer with utf-8", `const t = Buffer.from('admin:S3cretPassw0rd!', 'utf-8').toString('base64');`],
    ["Buffer inside a header", `const h = "Basic " + Buffer.from("admin:S3cretPassw0rd!").toString("base64");`],
    ["Buffer spread over spaces", `Buffer.from( "admin:S3cretPassw0rd!" ).toString( "base64" )`],
    ["btoa", `const t = btoa("admin:S3cretPassw0rd!");`],
    ["btoa with single quotes", `const t = btoa('admin:S3cretPassw0rd!');`],
    ["a password with colons", `btoa("svc:a:b:c1234")`],
  ])("is reported: %s", (_name, text) => {
    expect(basic(text)).toEqual(["basic_auth"]);
  });

  test.each([
    ["variables", `Buffer.from(user + ":" + pass).toString("base64")`],
    ["a template with interpolation", "Buffer.from(`${user}:${pass}`).toString('base64')"],
    ["a template with a literal part only", "Buffer.from(`admin:S3cretPassw0rd!`).toString('base64')"],
    ["a quoted literal with interpolation text", `Buffer.from("admin:\${pass}").toString("base64")`],
    ["hex encoding", `Buffer.from("admin:S3cretPassw0rd!", "hex").toString("base64")`],
    ["toString with another encoding", `Buffer.from("admin:S3cretPassw0rd!").toString("hex")`],
    ["toString with no encoding", `Buffer.from("admin:S3cretPassw0rd!").toString()`],
    ["no .toString at all", `Buffer.from("admin:S3cretPassw0rd!")`],
    ["a text with no colon", `Buffer.from("justwords").toString("base64")`],
    ["an empty password", `Buffer.from("admin:").toString("base64")`],
    ["an empty user", `btoa(":S3cretPassw0rd!")`],
    ["a short password (a time, a label)", `btoa("admin:ab12")`],
    ["a password equal to the user", `btoa("deploy:deploy")`],
    ["a sample password", `Buffer.from("user:password").toString("base64")`],
    ["the wrong:wrong fixture", `Buffer.from("wrong:wrong").toString("base64")`],
    ["btoa of a sample", `btoa("username:password")`],
    ["btoa of a variable", `btoa(user + ":" + pass)`],
    ["btoa of binary data", `btoa(String.fromCharCode(...bytes))`],
    ["a time string", `Buffer.from("12:30").toString("base64")`],
  ])("is not reported: %s", (_name, text) => {
    expect(basic(text)).toEqual([]);
  });

  test("a Basic header that is built from the same literal on one line is one match", () => {
    const text = `const h = "Basic " + Buffer.from("admin:S3cretPassw0rd!").toString("base64");`;
    expect(findSecrets(text, { includeHeuristics: false, ignorePlaceholders: true })).toHaveLength(1);
  });

  test("a production file is a warning, a test file is skipped", async () => {
    const root = makeTmpProject();
    try {
      writeProjectFile(root, "src/a.ts", `export const t = Buffer.from("admin:S3cretPassw0rd!").toString("base64");\n`);
      writeProjectFile(root, "src/a.test.ts", `export const t = Buffer.from("admin:S3cretPassw0rd!").toString("base64");\n`);
      const issues = (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
      expect(issues.map((i) => `${i.location?.file}:${i.code}:${i.severity}`)).toEqual(["src/a.ts:SECRET_BASIC_AUTH:warning"]);
    } finally {
      removeProject(root);
    }
  });
});

describe("credentials embedded in a URL", () => {
  const url = (rest: string): string[] => types(rest).filter((t) => t === "url_credential");

  test.each([
    ["https", `const u = "https://admin:S3cretPassw0rd@api.example.org/v1";`],
    ["http with a port", `fetch("http://svc:Zq8vK2mNx9@10.0.0.5:8080/x")`],
    ["amqp", `const q = 'amqp://app:Zq8vK2mNx9@broker.internal:5672/vhost';`],
    ["redis with an empty user", `new Redis("redis://:Zq8vK2mNx9@cache.internal:6379")`],
    ["mongodb", "const m = `mongodb://app:Zq8vK2mNx9@db.internal/app`;"],
    ["an ftp url", `"ftp://deploy:Zq8vK2mNx9@files.corp.net/in"`],
    ["a url in a longer string", `const m = "see https://svc:Zq8vK2mNx9@host.io/docs for details";`],
    ["a percent-encoded password", `"https://svc:p%40ss%21w0rd9@host.io"`],
  ])("is reported: %s", (_name, text) => {
    expect(url(text)).toEqual(["url_credential"]);
  });

  test.each([
    ["the documented placeholder user:pass", `"https://user:pass@example.com/x"`],
    ["a sample password", `"https://admin:password@host.io"`],
    ["a placeholder word", `"https://svc:changeme@host.io"`],
    ["a template", "`https://${user}:${pass}@host.io`"],
    ["a placeholder in angle brackets", `"https://<user>:<password>@host.io"`],
    ["a masked password", `"https://svc:*****@host.io"`],
    ["a bracket placeholder", `"https://svc:[password]@host.io"`],
    ["a curly placeholder", `"https://svc:{password}@host.io"`],
    ["a repeated-character password", `"https://svc:xxxxxxxx@host.io"`],
    ["a password equal to the user", `"https://deploy:deploy@host.io"`],
    ["no password", `"https://token@host.io/x"`],
    ["no host after the at sign", `"https://svc:Zq8vK2mNx9@"`],
    ["a port, not a password", `"http://localhost:3000/path"`],
    ["an email address in the query", `"https://host.io:8443/x?mail=a@b.io"`],
    ["a git ssh address", `"git@github.com:org/repo.git"`],
    ["an ssh url with a user only", `"ssh://git@github.com/org/repo.git"`],
    ["a mailto link", `"mailto:someone@example.org"`],
    ["a plain URL", `"https://example.org/docs/a@b"`],
  ])("is not reported: %s", (_name, text) => {
    expect(url(text)).toEqual([]);
  });

  test("a DATABASE_URL with a real password is one critical match from the database rule", () => {
    // Assembled at runtime so this fixture is not itself a literal credential in the repo.
    const password = ["Zq8vK2", "mNx9"].join("");
    const found = findSecrets(`const DATABASE_URL = "postgres://app:${password}@db.internal:5432/app";`, { includeHeuristics: false, ignorePlaceholders: true });
    expect(found.map((m) => `${m.type}:${m.blocking}`)).toEqual(["db_credential:true"]);
  });

  test("the match is advisory and never carries the password", () => {
    const [match] = findSecrets(`const u = "https://svc:Zq8vK2mNx9@host.io";`, { includeHeuristics: false, ignorePlaceholders: true });
    expect(match).toMatchObject({ type: "url_credential", blocking: false });
    expect(JSON.stringify(match)).not.toContain("Zq8vK2mNx9");
  });

  test("a URL and a Basic header on one line are two secrets", () => {
    const text = `get("https://svc:Zq8vK2mNx9@host.io", { Authorization: "Basic ${b64(REAL)}" });`;
    expect(types(text).sort()).toEqual(["basic_auth", "url_credential"]);
  });

  test("production is a SECRET_URL_CREDENTIAL warning, tests and comments are skipped", async () => {
    const root = makeTmpProject();
    try {
      const line = `export const u = "https://svc:Zq8vK2mNx9@host.io";\n`;
      writeProjectFile(root, "src/a.ts", line);
      writeProjectFile(root, "src/a.spec.ts", line);
      writeProjectFile(root, "src/b.ts", `// "https://svc:Zq8vK2mNx9@host.io"\nexport const b = 1;\n`);
      writeProjectFile(root, "src/c.ts", `${line.trim()} // muraqib-ignore-secret\n`);
      const issues = (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
      expect(issues.map((i) => `${i.location?.file}:${i.code}:${i.severity}`)).toEqual(["src/a.ts:SECRET_URL_CREDENTIAL:warning", "src/c.ts:SECRET_SUPPRESSED:info"]);
      expect(JSON.stringify(issues)).not.toContain("Zq8vK2mNx9");
    } finally {
      removeProject(root);
    }
  });
});
