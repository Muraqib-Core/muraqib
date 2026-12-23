import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";

const of = (code: string) => (source: string): string[] => findSecurityPatterns(source, "src/a.js").filter((f) => f.code === code).map((f) => `${f.line} ${f.detail}`);
const escape = of("SEC_XSS");
const cookie = of("SEC_SESSION_COOKIE");
const SESSION = "const session = require('express-session');\n";

describe("SEC_XSS: template escaping", () => {
  it.each([
    "swig.setDefaults({ root: views, autoescape: false });",
    "nunjucks.configure('views', { autoescape: false });",
    "const t = Handlebars.compile(src, { noEscape: true });",
  ])("reports %s", (source) => {
    expect(escape(source)).toHaveLength(1);
  });

  it.each([
    "nunjucks.configure('views', { autoescape: true });",
    "editor.setup({ autoescape: false });",
    "// swig: autoescape: false",
    "if (process.env.DEBUG) nunjucks.configure({ autoescape: false });",
  ])("accepts %s", (source) => {
    expect(escape(source)).toEqual([]);
  });
});

describe("SEC_SESSION_COOKIE", () => {
  it.each([
    ["no cookie settings", "app.use(session({ secret: s }));", "`secure` is not set, no `maxAge` or `expires`"],
    ["a commented cookie", "app.use(session({\n  secret: s,\n  /* cookie: { secure: true, maxAge: 1 } */\n}));", "`secure` is not set, no `maxAge` or `expires`"],
    ["httpOnly off", "app.use(session({ cookie: { httpOnly: false, secure: true, maxAge: 1 } }));", "`httpOnly` is false"],
    ["secure off", "const options = { cookie: { secure: false, maxAge: 1 } };\napp.use(session(options));", "`secure` is not set"],
    ["a cookie object without maxAge", "const cookie = { secure: true };\napp.use(session({ cookie }));", "no `maxAge` or `expires`"],
  ])("reports %s", (_name, source, detail) => {
    expect(cookie(SESSION + source).map((line) => line.slice(line.indexOf(" ") + 1))).toEqual([detail]);
  });

  it.each([
    ["safe settings", "app.use(session({ cookie: { secure: true, maxAge: 3600 } }));"],
    ["secure from the environment", "app.use(session({ cookie: { secure: isProduction, expires: tomorrow } }));"],
    ["secure set later", "const options = { cookie: { maxAge: 1 } };\nif (prod) options.cookie.secure = true;\napp.use(session(options));"],
    ["imported options", "app.use(session(sessionOptions));"],
    ["spread options", "app.use(session({ ...base }));"],
    ["an imported cookie", "app.use(session({ cookie: cookieSettings }));"],
  ])("accepts %s", (_name, source) => {
    expect(cookie(SESSION + source)).toEqual([]);
  });

  it("needs express-session, also under an ES import", () => {
    expect(cookie("app.use(session({}));")).toEqual([]);
    expect(cookie("import sess from 'express-session';\napp.use(sess({ secret }));")).toHaveLength(1);
  });
});

const codes = (source: string): string[] => findSecurityPatterns(source, "src/a.js").map((f) => f.code);
const MONGO = 'const { MongoClient } = require("mongodb");\n';

describe("SEC_NOSQL_INJECTION: $where from a parameter", () => {
  it("reports a parameter of the function", () => {
    expect(codes("function f(userId, threshold) {\n  const id = parseInt(userId);\n  return { $where: `this.userId == ${id} && this.stocks > '${threshold}'` };\n}")).toEqual(["SEC_NOSQL_INJECTION"]);
  });

  it.each([
    "function f(t) {\n  const n = Number(t);\n  return { $where: `this.a > ${n}` };\n}",
    "const MAX = 3;\nconst q = { $where: `this.a > ${MAX}` };",
    "function f(t) { return t; }\nconst q = { $where: `this.a > ${t}` };",
  ])("accepts %s", (source) => {
    expect(codes(source)).toEqual([]);
  });
});

describe("SEC_NOSQL_OPERATOR: a whole request object", () => {
  it.each(["users.find(req.query);", "users.findOne({ filter: req.body });", "users.deleteMany(req.body);"])("reports %s", (source) => {
    expect(codes(MONGO + source)).toEqual(["SEC_NOSQL_OPERATOR"]);
  });

  it.each(["users.find({ name: String(req.query.name) });", "users.updateOne({ _id: 1 }, req.body);", "users.findOne({ where: req.query });"])("accepts %s", (source) => {
    expect(codes(MONGO + source)).toEqual([]);
  });
});

describe("SEC_SSRF: a URL built in a variable", () => {
  it.each([
    'const needle = require("needle");\nconst url = req.query.url + req.query.symbol;\nneedle.get(url, cb);',
    "const url = `${req.query.host}/status`;\nfetch(url);",
  ])("reports %s", (source) => {
    expect(codes(source)).toEqual(["SEC_SSRF"]);
  });

  it.each(["const url = `${BASE}/u/${req.params.id}`;\nfetch(url);", "const url = API + req.query.path;\nfetch(url);"])("accepts %s", (source) => {
    expect(codes(source)).toEqual([]);
  });
});

describe("SEC_WEAK_HASH: more shapes", () => {
  it.each([
    "const h = crypto.createHash('md5');\nh.update(user.password);",
    "const stored = md5(password + salt);",
    "const stored = sha1(req.body.pwd);",
  ])("reports %s", (source) => {
    expect(codes(source)).toEqual(["SEC_WEAK_HASH"]);
  });

  it.each([
    "// pwned passwords\nconst h = createHash('sha1').update(password);",
    "function md5(password) {}",
    "const tag = md5(body);\nconst password = 1;",
    "const h = createHash('md5');\nh.update(file);",
  ])("accepts %s", (source) => {
    expect(codes(source)).toEqual([]);
  });
});
