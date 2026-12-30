import { describe, expect, test } from "vitest";
import { findSecurityPatterns } from "../../../src/core/security-patterns/find-patterns.js";

const codes = (source: string): string[] => findSecurityPatterns(source, "src/a.ts").map((finding) => finding.code);
const route = (body: string): string => `app.get("/x", async (req, res) => {\n  ${body}\n});\n`;

describe("request input run as code", () => {
  test.each([
    `new Function(req.body.code)();`,
    `Function("a", req.query.code)(1);`,
    `const source = req.body.code;\n  new Function("return " + source)();`,
    `vm.runInNewContext(req.body.code);`,
    `vm.runInThisContext(req.query.code);`,
    `new vm.Script(req.body.code);`,
    `new Function(body.code);`,
    `const body = await req.json();\n  new Function("return " + body);`,
  ])("%s", (body) => {
    expect(codes(route(body))).toEqual(["SEC_EVAL_INPUT"]);
  });

  test("a vm function imported by name", () => {
    expect(codes(`import { runInNewContext } from "node:vm";\n` + route(`runInNewContext(req.body.code);`))).toEqual(["SEC_EVAL_INPUT"]);
  });

  test("a vm.Script imported by name", () => {
    expect(codes(`import { Script } from "node:vm";\n` + route(`new Script(req.body.code);`))).toEqual(["SEC_EVAL_INPUT"]);
  });

  test.each([
    `new Function("data", "with(data){" + body + "}");`,
    `new Function(params.join(","), body.join(""));`,
    `new Function(...params, body);`,
    `const code = "return " + body;\n  new Function(code);`,
    `new Script(req.body.code);`,
    `new Function("return 1")();`,
    `vm.runInNewContext("1 + 1", { id: req.query.id });`,
    `const body = compile(template);\n  new Function("data", body);`,
    `isFunction(req.body.code);`,
    `runInContext(req.body.code);`,
    `// new Function(req.body.code)`,
  ])("is silent for %s", (body) => {
    expect(codes(route(body))).toEqual([]);
  });
});

describe("request options objects", () => {
  test.each([
    `await axios({ url: req.query.url });`,
    `await axios({ method: "get", url: req.body.target });`,
    `const { url } = req.query;\n  await got({ url });`,
    "await axios({ url: `${req.query.host}/a` });",
    `await axios({ data: { url: "x" }, url: req.body.url });`,
    `await axios({ headers: { a: "}" }, url: req.query.url });`,
    `await axios({ "url": req.query.url });`,
    `await axios({ data: { baseURL: "x" }, url: req.query.url });`,
  ])("%s", (body) => {
    expect(codes(route(body))).toEqual(["SEC_SSRF"]);
  });

  test.each([
    `await axios({ url: "https://api.example.com", params: req.query });`,
    `await axios({ baseURL: "https://api.example.com", url: req.query.path });`,
    "await axios({ url: `https://api.example.com/${req.query.id}` });",
    `await axios({ method: "post", data: { url: "x" } });`,
    `await axios({ data: { url: req.body.url }, url: "https://api.fixed.io" });`,
    `await axios({ method: "post", data: { url: req.body.url } });`,
    `await axios({ params: [{ url: req.query.url }], url: "https://api.fixed.io" });`,
  ])("is silent for %s", (body) => {
    expect(codes(route(body))).toEqual([]);
  });
});

test("a file with only ordinary functions is not parsed", () => {
  const plain = "const a = function (x) { return x; };\n".repeat(2000);
  const time = (source: string): number => {
    const started = performance.now();
    for (let i = 0; i < 5; i++) findSecurityPatterns(source, "src/a.ts");
    return performance.now() - started;
  };
  expect(time(plain)).toBeLessThan(time(`${plain}new Function(a);\n`) / 3);
});
