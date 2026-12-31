import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-multiline-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The findings of one file as `severity CODE:line`. */
function found(source: string, extension = "ts"): string[] {
  fs.writeFileSync(path.join(dir, `a.${extension}`), source);
  return performAsyncAudit(dir).findings.map((f) => `${f.severity} ${f.code}:${f.line}`);
}

const FETCH = 'fetch("/a", {\n  method: "POST",\n  body: "x",\n})';
const AXIOS = 'axios.post("/a", {\n  name: "x",\n  age: 1,\n})';
const AXIOS_CALL = 'axios({\n  url: "/a",\n  method: "POST",\n})';

const HANDLED: ReadonlyArray<readonly [string, string]> = [
  ["then and catch on their own lines", "\n  .then((r) => r.json())\n  .catch((e) => console.error(e));\n"],
  ["catch right after the closing parenthesis", ".catch((e) => console.error(e));\n"],
  ["comments and blank lines inside the chain", "\n  // it's a ) note\n\n  .then((r) => r.json())\n\n  /* .finally( */\n  .catch(log);\n"],
  ["a rejection handler as the second argument of then", ".then(ok, fail);\n"],
  ["the two handlers of then on their own lines", "\n  .then(\n    (r) => r.json(),\n    (e) => log(e),\n  );\n"],
  ["a catch after finally", "\n  .finally(stop)\n  .catch(log);\n"],
  ["a long chain", `\n${"  .then((r) => {\n    return r;\n  })\n".repeat(6)}  .catch(log);\n`],
  ["no semicolon", "\n  .then(use)\n  .catch(log)\nnext()\n"],
];

/** Line 1 is the call, line 5 the first link after `})`. A dropped `.then()` chain is one finding, at its `.then(`. */
const UNHANDLED: ReadonlyArray<readonly [string, string, string]> = [
  ["nothing after it", ";\n", "ASYNC_FLOATING_PROMISE:1"],
  ["only then", "\n  .then((r) => r.json());\n", "ASYNC_THEN_WITHOUT_CATCH:5"],
  ["only then, with a trailing comma", "\n  .then(\n    (r) => r.json(),\n  );\n", "ASYNC_THEN_WITHOUT_CATCH:5"],
  ["only finally", "\n  .finally(stop);\n", "ASYNC_FLOATING_PROMISE:1"],
  ["a catch in the next statement", ";\nload().catch(log);\n", "ASYNC_FLOATING_PROMISE:1"],
  ["a catch in the next statement, without semicolons", "\nload().catch(log)\n", "ASYNC_FLOATING_PROMISE:1"],
  ["then, and a catch in the next statement", "\n  .then(use);\nload().catch(log);\n", "ASYNC_FLOATING_PROMISE:1"],
  ["a catch inside the callback of then", "\n  .then((r) => save(r).catch(log));\n", "ASYNC_FLOATING_PROMISE:1"],
  ["a catch in a comment", "; // .catch(log)\n", "ASYNC_FLOATING_PROMISE:1"],
];

describe.each(["js", "ts", "tsx"])("a call with options on several lines in .%s", (extension) => {
  const severity = extension === "ts" ? "error" : "warning";

  describe.each([
    ["fetch", FETCH],
    ["axios.post", AXIOS],
    ["axios", AXIOS_CALL],
  ])("%s", (_callee, call) => {
    it.each(HANDLED)("is silent with %s", (_name, rest) => {
      expect(found(call + rest, extension)).toEqual([]);
    });

    it.each(UNHANDLED)("is reported with %s", (_name, rest, finding) => {
      expect(found(call + rest, extension)).toEqual([`${severity} ${finding}`]);
    });
  });

  it.each([
    ["on a later line", 'fetch("/a", {\n  method: "POST",\n  body: read().catch(log),\n});\n'],
    ["on the first line", 'fetch("/a", { body: read().catch(log),\n  method: "POST",\n});\n'],
    ["with a then callback in it", 'fetch("/a", {\n  body: read().then(ok, fail),\n});\n'],
  ])("is reported when the handler sits inside the options object, %s", (_name, source) => {
    expect(found(source, extension)).toEqual([`${severity} ASYNC_FLOATING_PROMISE:1`]);
  });

  it("is judged the same inside a function, and with CRLF line ends", () => {
    const inside = (rest: string): string => `function send() {\n  ${FETCH}${rest}}\n`.replaceAll("\n", "\r\n");
    expect(found(inside("\n    .then(use)\n    .catch(log);\n"), extension)).toEqual([]);
    expect(found(inside(";\n"), extension)).toEqual([`${severity} ASYNC_FLOATING_PROMISE:2`]);
  });
});

describe("the second argument of then", () => {
  it("is not a comma inside type arguments", () => {
    expect(found(`${FETCH}.then((r) => r.json() as Promise<Record<string, User>>);\n`)).toEqual(["error ASYNC_THEN_WITHOUT_CATCH:4"]);
    expect(found(`${FETCH}.then((r) => r.json() as Promise<Map<string, User>>, fail);\n`)).toEqual([]);
  });

  it.each([
    ["load, spaced", "load().then(n => n < max, e => log(e));\n"],
    ["fetch, spaced", 'fetch("/a").then(r => r.status < 400, e => log(e));\n'],
    ["load, minified", "load().then(n=>n<max,e=>log(e));\n"],
    ["fetch, minified", 'fetch("/a").then(r=>r.status<400,e=>log(e));\n'],
    ["a second handler that compares too", "load().then(n => n < max, e => e.code > 1 && log(e));\n"],
    ["a second handler with type arguments", "load().then(n => n < max, e => log<Info>(e));\n"],
    ["fetch with options on several lines", `${FETCH}.then(r => r.status < 400, e => log(e));\n`],
  ])("is seen after a comparison: %s", (_name, source) => {
    for (const extension of ["ts", "tsx"]) expect(found(source, extension)).toEqual([]);
  });

  it.each([
    ["a trailing comma", "load().then(use,);\n"],
    ["a comma in a return type", "load().then((r): Record<string, number> => use(r));\n"],
    ["a comma in nested type arguments", "load().then((r): Promise<Record<string, number>> => use(r));\n"],
    ["a comparison and no second handler", "load().then(n => n < max);\n"],
  ])("is not seen in %s", (_name, source) => {
    expect(found(source)).toEqual(["warning ASYNC_THEN_WITHOUT_CATCH:1"]);
  });

  it("is seen after type arguments of then itself", () => {
    expect(found(`${FETCH}\n  .then<User>((r) => r.json())\n  .catch(log);\n`)).toEqual([]);
  });

  it("is seen when the whole call is on one line", () => {
    expect(found('fetch("/a").then(ok, fail);\n')).toEqual([]);
    expect(found('fetch("/a").then(ok);\n')).toEqual(["error ASYNC_THEN_WITHOUT_CATCH:1"]);
  });
});

describe("a call that ends on its own line keeps the results it had", () => {
  it.each([
    ["then on the next line", 'fetch("/a")\n  .then(use);\n', ["warning ASYNC_THEN_WITHOUT_CATCH:2"]],
    ["then and catch on the next lines", 'fetch("/a")\n  .then(use)\n  .catch(log);\n', []],
    ["catch on the same line", 'fetch("/a").catch(log);\n', []],
    ["nothing after it", 'fetch("/a");\n', ["error ASYNC_FLOATING_PROMISE:1"]],
  ])("%s", (_name, source, expected) => {
    expect(found(source)).toEqual(expected);
  });
});
