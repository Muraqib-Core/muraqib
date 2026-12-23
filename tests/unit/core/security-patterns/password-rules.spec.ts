import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";

const of = (code: string) => (source: string, file = "src/a.js"): number[] => findSecurityPatterns(source, file).filter((f) => f.code === code).map((f) => f.line);
const plain = of("SEC_PLAINTEXT_PASSWORD");

describe("SEC_PLAINTEXT_PASSWORD: comparison", () => {
  it.each([
    ["a record against the body", "if (user.password === req.body.password) login();"],
    ["a record against a variable", "if (password !== user.password) fail();"],
    ["a compare function", "const comparePassword = (fromDB, fromUser) => {\n  return fromDB === fromUser;\n};"],
    ["a typed method", "class A { checkPassword(given: string, stored: string): boolean { return given === stored; } }"],
  ])("reports %s", (_name, source) => {
    expect(plain(source, "src/a.ts")).toHaveLength(1);
  });

  it.each([
    ["bcrypt", "if (await bcrypt.compare(req.body.password, user.password)) login();"],
    ["a confirmation", "if (req.body.password !== req.body.confirmPassword) fail();"],
    ["a confirmation field of a record", "if (user.password !== confirm) fail();"],
    ["a literal or null", "if (user.password === null || user.password === '') fail();"],
    ["a length check", "if (user.password.length === min) ok();"],
    ["a hash", "if (user.password === hashed) ok();"],
    ["a compare function on hashes", "function comparePassword(a, hash) { return a === hash; }"],
    ["a comment", "// user.password === password"],
    ["a type check", "if (typeof user.password === string) ok();"],
  ])("does not report %s", (_name, source) => {
    expect(plain(source)).toEqual([]);
  });

  it("skips client components", () => {
    expect(plain("if (user.password === password) x();", "src/a.tsx")).toEqual([]);
  });
});

describe("SEC_PLAINTEXT_PASSWORD: storage", () => {
  const add = (body: string): string => `function addUser(userName, password) {\n${body}\n}`;

  it.each([
    ["a shorthand parameter", add("const user = {\n  userName,\n  password // from the request\n};\nusers.insertOne(user);")],
    ["a body field", "users.insert({ password: req.body.password });"],
    ["a destructured field", "const { password } = req.body;\nusers.insertOne({ password });"],
    ["with the hash only in a comment", `const bcrypt = require("bcrypt");\n${add("users.insertOne({ password /* bcrypt.hashSync(password) */ });")}`],
  ])("reports %s", (_name, source) => {
    expect(plain(source)).toHaveLength(1);
  });

  it.each([
    ["a hashed value", add("const hash = await bcrypt.hash(password, 10);\nusers.insertOne({ password: hash });")],
    ["a reassigned value", add("password = await argon2.hash(password);\nusers.insertOne({ password });")],
    ["scrypt", add("const key = scryptSync(password, salt, 64);\nusers.insertOne({ password: key });")],
    ["an ORM create, which may have a hook", "User.create({ password: req.body.password });"],
    ["an unrelated insert", add("users.insertOne({ userName });")],
    ["a password that is not input", "users.insertOne({ password: generated });"],
  ])("does not report %s", (_name, source) => {
    expect(plain(source)).toEqual([]);
  });
});
