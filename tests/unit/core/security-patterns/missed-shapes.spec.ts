/**
 * Shapes of insecure code that the security-pattern rules used to miss, each next to safe code of the same shape.
 */
import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";
import { findAsyncEffects } from "../../../../src/core/react-guard.js";

const codes = (source: string): string[] => findSecurityPatterns(source, "src/a.ts").map((finding) => finding.code);
const CP = 'import { exec, spawn, execFile } from "child_process";\n';

describe("request input that is assigned after or across lines", () => {
  it.each([
    ["a later assignment", `${CP}let host;\nhost = req.query.h;\nexec("ping " + host);`],
    ["an appended value", `${CP}let cmd = "ls ";\ncmd += req.query.d;\nexec(cmd);`],
    ["an expression over several lines", `${CP}const cmd =\n  "ping " +\n  req.query.h;\nexec(cmd);`],
  ])("is followed through %s", (_name, source) => {
    expect(codes(source)).toEqual(["SEC_EXEC_INPUT"]);
  });

  it("does not spread to a const of another line", () => {
    expect(codes(`${CP}const host = "localhost"\nconst other = req.query.h\nexec("ping " + host);`)).toEqual([]);
  });
});

describe("shell commands under other shapes", () => {
  it.each([
    ["a renamed module", 'const cp2 = require("child_process");\ncp2.exec("ping " + req.query.h);'],
    ["a renamed require", 'const { exec: run } = require("child_process");\nrun("ping " + req.query.h);'],
    ["a renamed import", 'import { execSync as run } from "node:child_process";\nrun("ping " + req.query.h);'],
    ["spawn of a shell", `${CP}spawn("sh", ["-c", "ping " + req.query.h]);`],
    ["execFile of a shell", `${CP}execFile("/bin/bash", ["-c", req.query.h]);`],
  ])("reports %s", (_name, source) => {
    expect(codes(source)).toEqual(["SEC_EXEC_INPUT"]);
  });

  it.each([
    ["an argument list without a shell", `${CP}execFile("ping", [req.query.h]);`],
    ["a shell running a fixed command", `${CP}spawn("sh", ["-c", "ls -la"]);`],
  ])("accepts %s", (_name, source) => {
    expect(codes(source)).toEqual([]);
  });
});

describe("SQL statements", () => {
  it.each([
    ["starts with a comment", "db.query(`/* by id */ SELECT * FROM u WHERE id=${req.params.id}`);"],
    ["starts with a parenthesis", "db.query(`(SELECT ${req.params.id})`);"],
    ["takes a let that is assigned later", "let id = 1;\nid = req.query.id;\ndb.query('SELECT * FROM u WHERE id=' + id);"],
    ["takes a capitalised object from the request", "const Input = req.body;\ndb.query(`SELECT * FROM u WHERE id=${Input.id}`);"],
    ["takes an upper-case name from the request", "const ID = req.query.id;\ndb.query(`SELECT * FROM u WHERE id=${ID}`);"],
    ["takes an expression with braces", "db.query(`SELECT * FROM u WHERE id=${f({ a: req.query.id })}`);"],
  ])("is reported when it %s", (_name, source) => {
    expect(codes(source)).toEqual(["SEC_SQL_CONCAT"]);
  });
});

describe("a long run of comments before a statement", () => {
  it("is read in linear time", () => {
    const source = "db.query(`" + "/**/".repeat(70) + "x ${req.query.a}`);";
    const started = performance.now();
    expect(codes(source)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("TLS verification next to an unrelated condition", () => {
  it.each(["const o = { port: tls ? 443 : 80, rejectUnauthorized: false };", "const o = { ok: a && b, rejectUnauthorized: false };"])("reports %s", (source) => {
    expect(codes(source)).toEqual(["SEC_TLS_DISABLED"]);
  });

  it.each(["const o = process.env.X ? { ca: 1, rejectUnauthorized: false } : {};", "if (process.env.ALLOW_INSECURE) connect({ port: 1, rejectUnauthorized: false });"])("accepts %s", (source) => {
    expect(codes(source)).toEqual([]);
  });
});

describe("weak signing secrets", () => {
  it.each(['const key = process.env.JWT_SECRET || "dev";', 'const key = process.env["SESSION_SECRET"] ?? "dev";', 'session({ "secret": "keyboard cat" });'])("reports %s", (source) => {
    expect(codes(source)).toEqual(["SEC_WEAK_SECRET"]);
  });

  it.each(['const port = process.env.PORT || "3000";', "const key = process.env.JWT_SECRET;"])("accepts %s", (source) => {
    expect(codes(source)).toEqual([]);
  });
});

describe("async effects", () => {
  it("reports a hook with a type argument", () => {
    expect(findAsyncEffects("useEffect<void>(async () => {}, []);")).toHaveLength(1);
  });
});
