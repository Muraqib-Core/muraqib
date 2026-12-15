import { describe, expect, test } from "vitest";
import { analyzeChain, CATCH_SUFFIX, JS_CATCH_SUFFIX } from "../../../../../src/agent-v2/fix/fixers/promise-chain.js";
import { maskLiteralsAndComments } from "../../../../../src/utils/code-mask.js";

/** Runs the analysis on `source` and returns the fixed text, or the skip reason, or "none". */
function run(source: string, line: number, typed = true): string {
  const result = analyzeChain(source, maskLiteralsAndComments(source), line, typed);
  if (result.kind === "none") return "none";
  if (result.kind === "skip") return `skip: ${result.reason}`;
  return source.slice(0, result.offset) + result.text + source.slice(result.offset);
}

const C = CATCH_SUFFIX;

describe("analyzeChain: shapes that get a .catch()", () => {
  test.each([
    ["one line", "fetch(url).then((r) => r.json()).then(setData);\n", 1, `fetch(url).then((r) => r.json()).then(setData)${C};\n`],
    ["no semicolon", "fetch(url).then(use)\nnext()\n", 1, `fetch(url).then(use)${C}\nnext()\n`],
    ["trailing comment", "fetch(url).then(use); // go\n", 1, `fetch(url).then(use)${C}; // go\n`],
    ["trailing comment without semicolon", "fetch(url).then(use) // go\n", 1, `fetch(url).then(use)${C} // go\n`],
    ["method chain", "this.api.load(id).then(render);\n", 1, `this.api.load(id).then(render)${C};\n`],
    ["generic call", "axios.get<User>(url).then((r) => show(r.data));\n", 1, `axios.get<User>(url).then((r) => show(r.data))${C};\n`],
    ["optional call", "client?.load().then(show);\n", 1, `client?.load().then(show)${C};\n`],
    ["Promise.resolve", "Promise.resolve().then(run);\n", 1, `Promise.resolve().then(run)${C};\n`],
    ["Promise.all chain", "Promise.all([a(), b()]).then(done);\n", 1, `Promise.all([a(), b()]).then(done)${C};\n`],
    ["dynamic import", 'import("./x.js").then((m) => m.run());\n', 1, `import("./x.js").then((m) => m.run())${C};\n`],
    ["ends in finally", "load().then(a).finally(stop);\n", 1, `load().then(a).finally(stop)${C};\n`],
    ["iterator next is not a completion callback", "init().then(() => it.next());\n", 1, `init().then(() => it.next())${C};\n`],
    ["a name that only ends like one", "init().then(() => undone(1));\n", 1, `init().then(() => undone(1))${C};\n`],
    ["res.json in an Express handler", "init().then((r) => res.json(r));\n", 1, `init().then((r) => res.json(r))${C};\n`],
    ["finally in the middle", "load().then(a).finally(stop).then(b);\n", 1, `load().then(a).finally(stop).then(b)${C};\n`],
    ["callback body spans lines", "load().then((r) => {\n  use(r);\n});\n", 1, `load().then((r) => {\n  use(r);\n})${C};\n`],
    ["inside a function", "function run() {\n  load().then(use);\n}\n", 2, `function run() {\n  load().then(use)${C};\n}\n`],
    ["inside a useEffect callback", "useEffect(() => {\n  fetch('/a').then((r) => r.json()).then(setX);\n}, []);\n", 2, `useEffect(() => {\n  fetch('/a').then((r) => r.json()).then(setX)${C};\n}, []);\n`],
    ["inside a block after an if", "if (ok) {\n  load().then(use);\n}\n", 2, `if (ok) {\n  load().then(use)${C};\n}\n`],
    ["inside forEach with a block body", "items.forEach((item) => {\n  save(item).then(done);\n});\n", 2, `items.forEach((item) => {\n  save(item).then(done)${C};\n});\n`],
    ["last statement of a block without semicolon", "function f() { load().then(use) }\n", 1, `function f() { load().then(use)${C} }\n`],
  ])("%s", (_name, source, line, expected) => {
    expect(run(source, line)).toBe(expected);
  });

  test("one call per line: the handler goes on its own line, indented like the call before it", () => {
    const source = "fetch(url)\n  .then((r) => r.json())\n  .then(setData);\n";
    expect(run(source, 3)).toBe(`fetch(url)\n  .then((r) => r.json())\n  .then(setData)\n  ${C};\n`);
    expect(run(source, 2)).toBe(run(source, 3));
  });

  test("comments between the calls are kept and the issue line may be any .then line", () => {
    const source = "fetch(url)\n  // parse\n  .then((r) => r.json())\n  /* store */\n  .then(setData); // done\n";
    const fixed = run(source, 3);
    expect(fixed).toBe(`fetch(url)\n  // parse\n  .then((r) => r.json())\n  /* store */\n  .then(setData)\n  ${C}; // done\n`);
  });

  test("the first line of a multi-line chain may carry a .then too", () => {
    const source = "load().then(a)\n  .then(b);\n";
    expect(run(source, 1)).toBe(`load().then(a)\n  .then(b)\n  ${C};\n`);
  });

  test("CRLF files get CRLF line breaks and the file keeps its endings", () => {
    const source = "fetch(url)\r\n  .then(use);\r\nnext();\r\n";
    const fixed = run(source, 2);
    expect(fixed).toBe(`fetch(url)\r\n  .then(use)\r\n  ${C};\r\nnext();\r\n`);
    expect(fixed.replace(/\r\n/g, "")).not.toContain("\n");
  });

  test("tabs are kept as the indent", () => {
    const source = "function f() {\n\tfetch(u)\n\t\t.then(use);\n}\n";
    expect(run(source, 3)).toBe(`function f() {\n\tfetch(u)\n\t\t.then(use)\n\t\t${C};\n}\n`);
  });

  test("plain JavaScript gets a handler without a type annotation", () => {
    expect(run("load().then(use);\n", 1, false)).toBe(`load().then(use)${JS_CATCH_SUFFIX};\n`);
    expect(JS_CATCH_SUFFIX).not.toContain("unknown");
  });

  test("the handler logs the error (it never swallows it)", () => {
    expect(C).toContain("console.error(error)");
    expect(JS_CATCH_SUFFIX).toContain("console.error(error)");
  });

  test("a second run changes nothing: the result has a catch, so the chain is left alone", () => {
    const fixed = run("fetch(url).then(use);\n", 1);
    const again = run(fixed, 1);
    expect(again.startsWith("skip:")).toBe(true);
  });
});

describe("analyzeChain: shapes that stay manual", () => {
  test.each([
    ["returned", "function f() {\n  return load().then(use);\n}\n", 2, /returned, awaited/],
    ["awaited", "async function f() {\n  await load().then(use);\n}\n", 2, /returned, awaited/],
    ["void", "void load().then(use);\n", 1, /returned, awaited|deliberately dropped/],
    ["assigned const", "const p = load().then(use);\n", 1, /assigned|not a plain/],
    ["assigned later", "let p;\np = load().then(use);\n", 2, /assigned/],
    ["compound assignment", "total += load().then(use);\n", 1, /assigned/],
    ["ternary", "ok ? load().then(use) : null;\n", 1, /ternary or logical/],
    ["logical and", "ok && load().then(use);\n", 1, /ternary or logical/],
    ["logical or", "cache || load().then(use);\n", 1, /ternary or logical/],
    ["nullish", "cache ?? load().then(use);\n", 1, /ternary or logical/],
    ["argument", "register(\n  load().then(use)\n);\n", 2, /argument/],
    ["array element", "const all = [\n  load().then(use),\n];\n", 2, /argument/],
    ["arrow body", "const run = () => load().then(use);\n", 1, /not a plain|arrow/],
    ["arrow body in a JSX prop", "const x = <b onClick={() => load().then(use)} />;\n", 1, /object literal or a JSX attribute/],
    ["object property", "const o = {\n  p: load().then(use),\n};\n", 2, /object literal|ternary or logical/],
    ["two-argument then", "load().then(use, fail).then(done);\n", 1, /handles a rejection in part/],
    ["catch in the middle", "load().catch(fail).then(done);\n", 1, /handles a rejection in part/],
    ["already ends in a catch", "load().then(use).catch(fail);\n", 1, /handles a rejection in part/],
    ["Cypress", "cy.get('#a').then(use);\n", 1, /Cypress/],
    ["new Promise chain", "new Promise((r) => r(1)).then(use);\n", 1, /not a plain/],
    ["an operator before the call", "!load().then(use);\n", 1, /not a plain/],
    ["a statement after an if without braces", "if (ok) load().then(use);\n", 1, /not a plain/],
    ["throw", "throw load().then(use);\n", 1, /returned, awaited/],
    ["ends in another call", "load().then(use).json();\n", 1, /does not end in/],
    ["parenthesised start", "(load()).then(use);\n", 1, /not a plain/],
    ["done callback", "init().then(() => {\n  done(null, conn);\n});\n", 1, /completion callback/],
    ["cb callback", "init().then((r) => cb(r));\n", 1, /completion callback/],
    ["callback", "init().then((r) => callback(null, r));\n", 1, /completion callback/],
    ["next", "init().then(() => next());\n", 1, /completion callback/],
    ["resolve", "init().then((r) => resolve(r));\n", 1, /completion callback/],
    ["resolve called through a cast", "init().then(() => (resolve as Resolver)(node));\n", 1, /completion callback/],
    ["resolve with a non-null assertion", "init().then(() => (resolve!)(node));\n", 1, /completion callback/],
    ["reject", "init().then(use).then(() => reject(new Error('x')));\n", 1, /completion callback/],
  ])("%s", (_name, source, line, reason) => {
    const result = run(source, line);
    expect(result.startsWith("skip:")).toBe(true);
    expect(result).toMatch(reason);
  });

  test("nothing inside a string, a template or a comment is a chain", () => {
    expect(run('const s = "load().then(use)";\n', 1)).toBe("none");
    expect(run("// load().then(use);\nnext();\n", 2)).toBe("none");
    expect(run("const t = `load().then(use)`;\n", 1)).toBe("none");
  });

  test("a statement that is not a chain at all is none", () => {
    expect(run("load();\n", 1)).toBe("none");
    expect(run("\n", 1)).toMatch(/^skip:/);
  });
});
