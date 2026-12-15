import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";

const lines = (content: string, file = "src/a.ts"): number[] => findSecurityPatterns(content, file).filter((f) => f.code === "SEC_TLS_DISABLED").map((f) => f.line);

describe("SEC_TLS_DISABLED: what is reported", () => {
  it.each([
    ["an https agent", "const agent = new https.Agent({ rejectUnauthorized: false });"],
    ["a pg ssl option", "const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });"],
    ["tls.connect", "tls.connect({ host, port, rejectUnauthorized: false });"],
    ["no spaces", "const o = {rejectUnauthorized:false};"],
    ["a quoted-free multi-space form", "const o = { rejectUnauthorized   :   false };"],
    ["the env variable as a string", "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';"],
    ["the env variable with double quotes", 'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";'],
    ["the env variable as a number", "process.env.NODE_TLS_REJECT_UNAUTHORIZED = 0;"],
    ["the env variable with a bracket key", "process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';"],
    ["inside a function body", "function f() {\n  return fetch(url, { agent: new Agent({ rejectUnauthorized: false }) });\n}"],
  ])("%s", (_name, code) => {
    expect(lines(code)).toHaveLength(1);
  });

  it("gives the line of the setting in a multi-line object", () => {
    expect(lines("const pool = new Pool({\n  host,\n  ssl: {\n    rejectUnauthorized: false,\n  },\n});")).toEqual([4]);
  });

  it.each(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"])("works in a .%s file", (extension) => {
    expect(lines("const o = { rejectUnauthorized: false };", `src/a.${extension}`)).toEqual([1]);
  });

  it("reports the same line in a CRLF file", () => {
    expect(lines("const a = 1;\r\nconst o = {\r\n  rejectUnauthorized: false,\r\n};\r\n")).toEqual([3]);
  });
});

describe("SEC_TLS_DISABLED: what is not reported", () => {
  it.each([
    ["verification on", "const o = { rejectUnauthorized: true };"],
    ["a computed value", "const o = { rejectUnauthorized: !allowInsecure };"],
    ["a comment", "// rejectUnauthorized: false\nconst a = 1;"],
    ["a block comment", "/* rejectUnauthorized: false */"],
    ["a string", "const text = 'rejectUnauthorized: false';"],
    ["a template literal", "const text = `set rejectUnauthorized: false`;"],
    ["the env variable set to 1", "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';"],
    ["the env variable read", "const v = process.env.NODE_TLS_REJECT_UNAUTHORIZED;"],
    ["the env variable compared", "if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') warn();"],
    ["JSX text", "export const A = () => <p>rejectUnauthorized: false</p>;"],
    ["a ternary opt-in", "const ssl = allowInsecureSsl ? { rejectUnauthorized: false } : { rejectUnauthorized: true };"],
    ["a && flag", "const ssl = isLocalDev && { rejectUnauthorized: false };"],
    ["an if on an env read", "if (process.env.ALLOW_INSECURE_TLS) {\n  agent = new Agent({ rejectUnauthorized: false });\n}"],
    ["an if on NODE_ENV", "if (process.env.NODE_ENV !== 'production') {\n  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';\n}"],
    ["an if without braces", "if (process.env.NODE_ENV === 'development')\n  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';"],
    ["an if on a flag, on one line", "if (allowInsecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';"],
    ["an object inside an opt-in ternary", "const o = flag\n  ? {\n      ssl: { rejectUnauthorized: false },\n    }\n  : {};"],
    ["a switch case on a no-verify setting", "switch (mode) {\n  case 'no-verify':\n    return { rejectUnauthorized: false };\n}"],
    ["an if on a no-verify setting", "if (this.ssl === 'no-verify') {\n  this.ssl = { rejectUnauthorized: false };\n}"],
    ["the marker on the line", "const o = { rejectUnauthorized: false }; // muraqib-ignore-security"],
    ["the marker on the line above", "// muraqib-ignore-security\nconst o = { rejectUnauthorized: false };"],
  ])("%s", (_name, code) => {
    expect(lines(code, "src/A.tsx")).toEqual([]);
  });

  it("still reports a case that is not an opt-in", () => {
    expect(lines("switch (mode) {\n  case 'prod':\n    return { rejectUnauthorized: false };\n}")).toEqual([3]);
  });

  it("still reports a setting after an opt-in block has ended", () => {
    const code = "if (process.env.ALLOW_INSECURE) {\n  a();\n}\nconst o = { rejectUnauthorized: false };\n";
    expect(lines(code)).toEqual([4]);
  });

  it("never puts the matched text or any value in the detail", () => {
    const [finding] = findSecurityPatterns("const o = { rejectUnauthorized: false };", "a.js");
    expect(finding?.detail).toBe("rejectUnauthorized is false");
  });
});
