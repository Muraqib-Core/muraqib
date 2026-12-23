import { describe, expect, test } from "vitest";
import { containsSecret, redactText } from "../../../../src/agent-v2/explain/redact.js";

const j = (...parts: string[]): string => parts.join("");

const FORMATS: ReadonlyArray<readonly [string, string]> = [
  ["stripe live", ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_")],
  ["github pat", j("gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3")],
  ["github fine-grained", j("github", "_pat_", "A1b2C3d4E5f6G7h8I9j0K1l2")],
  ["aws", j("AK", "IA", "ABCDEFGHIJKLMNOP")],
  ["slack", j("xo", "xb-", "1234567890-abcdefgh")],
  ["openai style", j("sk", "-", "A1b2C3d4E5f6G7h8I9j0")],
  ["google api", j("AI", "za", "SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4")],
  ["jwt", j("ey", "J", "hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456")],
  ["url credentials", j("postgres", "://", "admin", ":", "hunter2pass", "@", "db.example.com/app")],
  ["basic header", j("Ba", "sic ", "YWRtaW46UzNjcmV0UGFzc3cwcmQh")],
  ["buffer basic credential", j("Buffer", ".from(", "\"admin", ":S3cretPassw0rd!", "\"", ")")],
  ["btoa basic credential", j("bt", "oa(", "'admin", ":S3cretPassw0rd!", "'", ")")],
  ["private key", j("-----BEGIN ", "RSA PRIVATE KEY-----\nMIIEabc123\n-----END ", "RSA PRIVATE KEY-----")],
];

describe("redactText", () => {
  test.each(FORMATS)("redacts %s credential", (_name, secret) => {
    const out = redactText(`before ${secret} after`);
    expect(out).toContain("[REDACTED]");
    expect(out).not.toContain(secret);
    expect(out).toContain("before");
    expect(out).toContain("after");
  });

  test("assignment keeps the name and drops the value", () => {
    const value = j("hunter2", "Value99");
    const out = redactText(`DB_PASSWORD = "${value}"`);
    expect(out).toContain("DB_PASSWORD");
    expect(out).toContain("[REDACTED]");
    expect(out).not.toContain(value);
    expect(redactText(`api_token: ${value}`)).toBe("api_token: [REDACTED]");
  });

  test("extraSecrets are removed everywhere", () => {
    const key = j("my", "-plain-", "apikey-value");
    const out = redactText(`a ${key} b ${key}`, [key]);
    expect(out).not.toContain(key);
    expect(out.match(/\[REDACTED\]/g)).toHaveLength(2);
  });

  test("very short extraSecrets are ignored", () => {
    expect(redactText("abc abc", ["abc"])).toBe("abc abc");
  });

  test("plain text is untouched", () => {
    const text = "A promise is never awaited in src/server.ts:12";
    expect(redactText(text)).toBe(text);
  });
});

describe("containsSecret", () => {
  test("true for a recognised credential", () => {
    expect(containsSecret(`token ${["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_")}`)).toBe(true);
  });
  test("false for clean text", () => {
    expect(containsSecret("Floating promise in src/a.ts line 3")).toBe(false);
    expect(containsSecret("")).toBe(false);
  });
});

describe("redactText bearer tokens", () => {
  test("removes a bearer token even when a quote follows it", () => {
    const token = ["abc123", "DEF456", "ghi789"].join("");
    const out = redactText(`{"header":"Bearer ${token}"}`);
    expect(out).not.toContain(token);
    expect(containsSecret(out)).toBe(false);
  });
});

describe("redactText Basic credentials", () => {
  const encoded = ["YWRtaW46", "UzNjcmV0UGFzc3cwcmQh"].join("");

  test("removes a Basic header value and nothing else", () => {
    const out = redactText(`Authorization: "Basic ${encoded}" for host`);
    expect(out).not.toContain(encoded);
    expect(out).toContain("for host");
    expect(containsSecret(out)).toBe(false);
  });

  test("the guard's detector sees the header, so the explainer would skip the network call", () => {
    expect(containsSecret(`Authorization: "Basic ${encoded}"`)).toBe(true);
  });
});

describe("redactText URL scheme bound", () => {
  test.each([
    ["letters", "a".repeat(100_000)],
    ["dot-separated letters (a word boundary at every start)", "a.".repeat(50_000)],
  ])("100k chars without :// finish well under 1s: %s", (_name, hostile) => {
    const start = performance.now();
    const out = redactText(hostile);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(out).toBe(hostile);
  });

  test("normal URL credentials are redacted exactly as before", () => {
    const url = j("postgres", "://", "admin", ":", "hunter2pass", "@", "db.example.com/app");
    expect(redactText(`url ${url} end`)).toBe("url [REDACTED]db.example.com/app end");
    expect(redactText(j("git+ssh", "://", "u", ":", "pw123456", "@", "h.io/r"))).toBe("[REDACTED]h.io/r");
  });

  test("plain URLs without credentials are untouched", () => {
    const plain = "see https://example.com/docs?a=1 for details";
    expect(redactText(plain)).toBe(plain);
  });
});

describe("redactText cases that used to leak", () => {
  const password = j("Xk9!mQ2", "#vL7pR4wT");
  const weak = j("hunter2", "value");
  const sendgrid = j("SG", ".", "A1b2C3d4E5f6G7h8I9j0K1", ".", "a1B2c3D4e5F6g7H8i9J0k1L2");
  const webhook = j("https://hooks.", "slack.com/services/", "T00000000/B00000000/", "A1b2C3d4E5f6G7h8");

  test.each([
    ["typed constant", `const dbPassword: string = "${password}";`, password],
    ["JSON property", `{"password": "${weak}"}`, weak],
    ["positional argument", `db.open("admin", "${password}")`, password],
    ["login argument", `login("admin", "${weak}")`, weak],
    ["env fallback", `const apiKey = process.env.API_KEY || "${weak}";`, weak],
    ["comparison", `if (password === "${weak}") {}`, weak],
    ["SendGrid key", `send(${sendgrid})`, sendgrid],
    ["Slack webhook", `post to ${webhook} now`, webhook],
  ])("%s", (_name, text, secret) => {
    expect(redactText(text)).not.toContain(secret);
  });

  test("the gate also knows SendGrid keys and webhook URLs", () => {
    expect(containsSecret(sendgrid)).toBe(true);
    expect(containsSecret(webhook)).toBe(true);
  });

  test("type annotations alone are not treated as values", () => {
    for (const text of ["function f(password: string, token: boolean) {}", "const apiKey: string = load();", "import x from './Button2.js';"]) expect(redactText(text)).toBe(text);
  });
});
