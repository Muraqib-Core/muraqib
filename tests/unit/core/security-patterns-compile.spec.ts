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
  ])("%s", (body) => {
    expect(codes(route(body))).toEqual(["SEC_EVAL_INPUT"]);
  });

  test("a vm function imported by name", () => {
    expect(codes(`import { runInNewContext } from "node:vm";\n` + route(`runInNewContext(req.body.code);`))).toEqual(["SEC_EVAL_INPUT"]);
  });

  test.each([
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
