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

  test("the ignore marker on the line skips it", async () => {
    const root = project();
    writeProjectFile(root, "src/client.ts", `export const h = { Authorization: "Basic ${b64(REAL)}" }; // muraqib-ignore-secret\n`);
    expect(await scan(root)).toEqual([]);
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
