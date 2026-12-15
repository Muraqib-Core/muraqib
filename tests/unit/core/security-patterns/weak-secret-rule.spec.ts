import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";
import { isWeakSecretValue } from "../../../../src/core/security-patterns/weak-secret-rule.js";

const found = (content: string, file = "src/a.ts"): Array<{ line: number; detail: string }> =>
  findSecurityPatterns(content, file).filter((f) => f.code === "SEC_WEAK_SECRET").map((f) => ({ line: f.line, detail: f.detail }));
const lines = (content: string, file?: string): number[] => found(content, file).map((f) => f.line);

describe("isWeakSecretValue", () => {
  it.each(["secret", "keyboard cat", "changeme", "your-256-bit-secret", "a", "x".repeat(31), "Super-Secret", "YOUR_SECRET_KEY_HERE_PLEASE_CHANGE_IT_1234", "DO NOT USE THIS VALUE. INSTEAD, CREATE A COMPLEX SECRET"])("%s is weak", (value) => {
    expect(isWeakSecretValue(value)).toBe(true);
  });

  it.each(["", "   ", "9f2c1d7a8b4e6f03a5d9c2e1b7f48a06", "k8Jx2Qm7ZpL4vN9sT1wB6yD3cF5hR0aE"])("%s is not reported as weak", (value) => {
    expect(isWeakSecretValue(value)).toBe(false);
  });
});

describe("SEC_WEAK_SECRET: what is reported", () => {
  it.each([
    ["jwt.sign with a literal", "const t = jwt.sign({ id }, 'secret');"],
    ["jwt.verify with a literal", "const p = jwt.verify(token, \"mysecret\");"],
    ["jsonwebtoken.sign", "jsonwebtoken.sign(payload, 'abc123', { expiresIn: '1h' });"],
    ["a multi-line sign call", "jwt.sign(\n  { id },\n  'shh',\n  { expiresIn: '1h' },\n);"],
    ["the express-session default", "app.use(session({ secret: 'keyboard cat', resave: false }));"],
    ["a JWT_SECRET fallback", "const JWT_SECRET = process.env.JWT_SECRET || 'supersecret';"],
    ["a nullish fallback", "const secret = process.env.SECRET ?? 'dev';"],
    ["a bracket env read with a fallback", "const secret = process.env['AUTH_SECRET'] || 'dev';"],
    ["a passport option", "new Strategy({ secretOrKey: 'secretKey', jwtFromRequest })"],
    ["a Nest module option", "JwtModule.register({ secret: 'secretKey' })"],
    ["a constants object", "export const jwtConstants = { secret: 'DO NOT USE THIS VALUE. INSTEAD, CREATE A COMPLEX SECRET AND KEEP IT SAFE OUTSIDE OF THE SOURCE CODE.' };"],
    ["an assignment to a member", "this.sessionSecret = 'abc';"],
    ["an env variable set in the code", "process.env.JWT_SECRET = 'test';"],
    ["a template literal without ${}", "const jwtSecret = `secret`;"],
    ["NEXTAUTH_SECRET", "const NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'changeme';"],
    ["a refresh secret", "const refreshSecret = 'refresh';"],
    ["a JSX attribute", "export const A = () => <Auth secret=\"abc\" />;"],
  ])("%s", (_name, code) => {
    expect(lines(code, "src/a.tsx")).toHaveLength(1);
  });

  it("uses a bare sign/verify only in a file that imports jsonwebtoken", () => {
    expect(lines("import { sign } from 'jsonwebtoken';\nsign({ id }, 'abc');")).toEqual([2]);
    expect(lines("function sign(a, b) {}\nsign({ id }, 'abc');")).toEqual([]);
  });

  it("gives the line of the call or the property in CRLF files", () => {
    expect(lines("const a = 1;\r\nconst b = {\r\n  secret: 'abc',\r\n};\r\n")).toEqual([3]);
    expect(lines("a();\r\njwt.sign(\r\n  x,\r\n  'abc',\r\n);\r\n")).toEqual([2]);
  });

  it("reports one finding for a line that matches twice", () => {
    expect(lines("const o = { secret: 'abc', jwtSecret: 'def' };")).toEqual([1]);
  });
});

describe("SEC_WEAK_SECRET: what is not reported", () => {
  it.each([
    ["an environment read with no fallback", "const secret = process.env.JWT_SECRET;"],
    ["a non-null assertion", "const jwtSecret = process.env.JWT_SECRET!;"],
    ["an env read passed to sign", "jwt.sign(payload, process.env.JWT_SECRET, opts);"],
    ["an env fallback that is computed", "const secret = process.env.SECRET || crypto.randomBytes(32).toString('hex');"],
    ["a computed secret", "const jwtSecret = crypto.randomBytes(48).toString('hex');"],
    ["an empty literal", "const o = { secret: '' };"],
    ["a long random literal (SecretGuard's job)", "const o = { secret: '9f2c1d7a8b4e6f03a5d9c2e1b7f48a06d3e5c9b1a2f4e8d7c6b5a49382716f0e' };"],
    ["a template with an expression", "const jwtSecret = `${prefix}-secret`;"],
    ["a concatenation", "const secret = 'abc' + suffix;"],
    ["a method call on the literal", "const secret = 'abc'.repeat(3);"],
    ["a name that is not a secret", "const o = { title: 'secret', label: 'keyboard cat', clientName: 'abc' };"],
    ["a comparison", "if (secret === 'abc') run();"],
    ["a comment", "// const jwtSecret = 'abc';\n/* secret: 'abc' */"],
    ["a string", "const text = \"secret: 'abc'\";"],
    ["text that only looks like a call", "const text = \"jwt.sign(user, 'secret')\";"],
    ["a call that is not jwt", "crypto.sign(data, 'abc');"],
    ["the marker on the line", "const o = { secret: 'abc' }; // muraqib-ignore-security"],
    ["the marker on the line above", "// muraqib-ignore-security\nconst o = { secret: 'abc' };"],
  ])("%s", (_name, code) => {
    expect(lines(code)).toEqual([]);
  });

  it("does not read JSX text as code", () => {
    expect(lines("export const A = () => <p>secret: 'abc'</p>;", "src/A.tsx")).toEqual([]);
  });
});

describe("SEC_WEAK_SECRET: the finding never contains the value", () => {
  it("gives a length and nothing else", () => {
    const [finding] = found("app.use(session({ secret: 'keyboard cat' }));");
    expect(finding?.detail).toBe("a literal secret of 12 characters");
    const [fallback] = found("const JWT_SECRET = process.env.JWT_SECRET || 'supersecret';");
    expect(fallback?.detail).toBe("a literal fallback of 11 characters for an environment variable");
    expect(`${finding?.detail}${fallback?.detail}`).not.toMatch(/keyboard|supersecret|JWT_SECRET/);
  });
});
