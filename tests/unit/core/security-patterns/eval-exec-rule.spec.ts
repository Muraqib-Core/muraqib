import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";

const IMPORT = "const { exec, execSync, spawn, spawnSync, execFile } = require('child_process');\n";
const found = (content: string, file = "src/a.js"): Array<[string, number]> =>
  findSecurityPatterns(content, file).filter((f) => f.code === "SEC_EVAL_INPUT" || f.code === "SEC_EXEC_INPUT").map((f) => [f.code, f.line]);
const execLines = (body: string): number[] => found(IMPORT + body).map(([, line]) => line - 1);

describe("SEC_EVAL_INPUT", () => {
  it.each([
    ["req.body", "eval(req.body.expression);"],
    ["req.query", "const r = eval(req.query.q);"],
    ["request.nextUrl", "eval(request.nextUrl.searchParams.get('x'));"],
    ["a concatenation", "eval('(' + req.body.json + ')');"],
    ["a template", "eval(`1 + ${req.params.n}`);"],
    ["a bare body", "eval(body.code);"],
    ["koa ctx", "eval(ctx.request.body.code);"],
    ["ctx.query", "eval(ctx.query.code);"],
    ["hono c.req", "eval(await c.req.text());"],
    ["a destructured value", "const { formula } = req.body;\neval(formula);"],
    ["a value copied from the request", "const code = req.query.code;\nconst wrapped = '(' + code + ')';\neval(wrapped);"],
  ])("reports %s", (_name, code) => {
    expect(found(code).map(([c]) => c)).toEqual(["SEC_EVAL_INPUT"]);
  });

  it.each([
    ["a literal", "eval('1 + 1');"],
    ["a variable with no request source", "eval(expression);"],
    ["a method named eval", "page.eval(req.body.code);"],
    ["a function called evaluate", "evaluate(req.body.code);"],
    ["a comment", "// eval(req.body.code);"],
    ["a string", "const t = 'eval(req.body.code)';"],
    ["a number made from input", "eval(Number(req.query.n));"],
    ["the marker", "eval(req.body.code); // muraqib-ignore-security"],
  ])("does not report %s", (_name, code) => {
    expect(found(code)).toEqual([]);
  });

  it("does not need child_process to report eval", () => {
    expect(found("eval(req.body.code);")).toHaveLength(1);
  });
});

describe("SEC_EXEC_INPUT: what is reported", () => {
  it.each([
    ["a template", "exec(`ping -c 1 ${req.query.host}`, cb);"],
    ["a concatenation", "exec('ping ' + req.body.host, cb);"],
    ["execSync", "execSync(`ls ${req.params.dir}`);"],
    ["child_process.exec", "child_process.exec(`ls ${req.query.d}`, cb);"],
    ["cp.execSync", "cp.execSync('ls ' + req.query.d);"],
    ["request.* in a Next route", "exec(`dig ${request.nextUrl.searchParams.get('h')}`);"],
    ["a destructured value", "const { host } = req.body;\nexec(`ping ${host}`);"],
    ["a renamed destructured value", "const { host: target } = req.query;\nexec('ping ' + target);"],
    ["a copied value", "const host = req.query.host;\nconst cmd = 'ping ' + host;\nexecSync(cmd);"],
    ["a bare query variable", "exec(`grep ${query} data.txt`);"],
    ["a promisified exec", "const { promisify } = require('util');\nconst run = promisify(exec);\nawait run(`ls ${req.query.d}`);"],
    ["a promisified exec with util.promisify", "const execAsync = util.promisify(exec);\nawait execAsync('ls ' + req.query.d);"],
    ["spawn with shell: true", "spawn('convert', [req.body.input], { shell: true });"],
    ["spawn with a shell path", "spawn(`tool ${req.query.x}`, { shell: '/bin/bash' });"],
    ["spawnSync with shell", "spawnSync('sh', ['-c', req.body.cmd], { shell: true });"],
    ["a multi-line call", "exec(\n  `ping -c 1 ${req.query.host}`,\n  cb,\n);"],
  ])("%s", (_name, code) => {
    expect(found(IMPORT + code).map(([c]) => c)).toEqual(["SEC_EXEC_INPUT"]);
  });

  it("reports the line of the call, also with CRLF", () => {
    const text = `${IMPORT}const a = 1;\nexec(\n  \`ping \${req.query.host}\`,\n  cb,\n);\n`;
    expect(execLines(text.slice(IMPORT.length))).toEqual([2]);
    expect(found(text.replace(/\n/g, "\r\n"))).toEqual(found(text));
  });

  it("works in every JavaScript and TypeScript extension", () => {
    for (const extension of ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"]) {
      expect(found(`import { exec } from 'child_process';\nexec(\`ls \${req.query.d}\`);`, `src/a.${extension}`)).toEqual([["SEC_EXEC_INPUT", 2]]);
    }
  });

  it("accepts the node: import form and an ES import", () => {
    expect(found("import { exec } from 'node:child_process';\nexec('a' + req.body.x);")).toHaveLength(1);
    expect(found("const cp = await import('child_process');\ncp.exec('a' + req.body.x);")).toHaveLength(1);
  });
});

describe("SEC_EXEC_INPUT: what is not reported", () => {
  it.each([
    ["a static command", "exec('ls -la');"],
    ["a static template", "exec(`ls -la`);"],
    ["a constant interpolation", "const DIR = '/srv';\nexec(`ls ${DIR}`);"],
    ["a variable with no request source", "exec(`ls ${dir}`);"],
    ["execFile", "execFile('ping', ['-c', '1', req.query.host], cb);"],
    ["spawn without a shell", "spawn('convert', [req.body.input, 'out.png']);"],
    ["spawn with shell: false", "spawn('convert', [req.body.input], { shell: false });"],
    ["spawn with a static command and a shell", "spawn('ls -la', { shell: true });"],
    ["a numeric coercion", "const pid = Number(req.query.pid);\nexec(`kill ${pid}`);"],
    ["parseInt in the template", "exec(`kill ${parseInt(req.params.pid, 10)}`);"],
    ["a regular expression exec", "const m = /a/.exec(req.query.q);"],
    ["a method exec", "const rows = query.exec(req.query.q);"],
    ["a mongoose exec", "Model.find({ a: req.query.a }).exec();"],
    ["a comment", "// exec(`rm ${req.query.p}`);"],
    ["a string", "const t = 'exec(`rm ${req.query.p}`)';"],
    ["a property key named query", "exec(`ls`, { query: 1 });"],
    ["an options object that carries the input", "exec('ls', { cwd: req.query.dir }, cb);"],
    ["the marker", "exec(`ls ${req.query.d}`); // muraqib-ignore-security"],
    ["the marker on the line above", "// muraqib-ignore-security\nexec(`ls ${req.query.d}`);"],
  ])("%s", (_name, code) => {
    expect(found(IMPORT + code)).toEqual([]);
  });

  it("does nothing in a file that does not import child_process", () => {
    expect(found("const exec = (q) => db.run(q);\nexec(`SELECT ${req.query.q}`);")).toEqual([]);
    expect(found("// child_process\nexec(`ls ${req.query.d}`);")).toEqual([]);
  });

  it("never puts the command or the input in the detail", () => {
    const [finding] = findSecurityPatterns(`${IMPORT}exec(\`ping \${req.query.host}\`);`, "a.js");
    expect(finding?.detail).toBe("a shell command is built from request input");
  });
});
