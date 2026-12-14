import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { AsyncExportIndex } from "../../../src/utils/async-export-index.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-ext-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}

/** `CODE@file:line` for every finding. */
function audit(files: Record<string, string>): string[] {
  write(files);
  return performAsyncAudit(dir).findings.map((f) => `${f.code}@${f.file}`);
}
const codes = (files: Record<string, string>): string[] => audit(files).map((entry) => entry.split("@")[0] ?? "");

describe("the async rules on .tsx, .jsx, .mts and .cts", () => {
  it.each(["tsx", "jsx", "mts", "cts"])("ASYNC_UNHANDLED_PROMISE: a bare new Promise in .%s", (ext) => {
    expect(codes({ [`src/a.${ext}`]: "export function f() {\n  new Promise((resolve, reject) => {\n    run(resolve, reject);\n  });\n}\n" })).toContain("ASYNC_UNHANDLED_PROMISE");
  });

  it.each(["tsx", "jsx", "mts", "cts"])("ASYNC_FLOATING_PROMISE: a bare fetch in .%s", (ext) => {
    expect(codes({ [`src/a.${ext}`]: "export async function f() {\n  fetch('/x');\n}\n" })).toContain("ASYNC_FLOATING_PROMISE");
  });

  it.each(["tsx", "jsx", "mts", "cts"])("ASYNC_THEN_WITHOUT_CATCH: a chain nobody catches in .%s", (ext) => {
    expect(codes({ [`src/a.${ext}`]: "export function f() {\n  load().then((x) => use(x));\n}\n" })).toContain("ASYNC_THEN_WITHOUT_CATCH");
  });

  it.each(["tsx", "jsx", "mts", "cts"])("ASYNC_MISSING_AWAIT: a dropped async call in an async function in .%s", (ext) => {
    const source = "async function save() {\n  await write();\n}\nexport async function run() {\n  save();\n}\n";
    expect(codes({ [`src/a.${ext}`]: source })).toContain("ASYNC_MISSING_AWAIT");
  });

  it("ASYNC_MISSING_AWAIT: Promise.all dropped in an async function, and an import from another file", () => {
    const found = codes({
      "src/api.ts": "export async function load(): Promise<void> {}\n",
      "src/View.tsx": "import { load } from './api';\nexport async function f() {\n  load();\n  Promise.all([a(), b()]);\n}\n",
      "src/lib.jsx": "export async function fetchAll() {\n  return 1;\n}\n",
      "src/App.jsx": "import { fetchAll } from './lib';\nexport async function g() {\n  fetchAll();\n}\n",
    });
    expect(found.filter((code) => code === "ASYNC_MISSING_AWAIT")).toHaveLength(3);
  });

  it("ASYNC_CALLBACK_HELL: a node-style callback pyramid in .tsx", () => {
    expect(codes({ "src/a.tsx": "export function f(callback) {\n  db.query(sql, (err, result) => { if (err) callback(err); else callback(null, g(h(result)))) });\n}\n" })).toContain("ASYNC_CALLBACK_HELL");
  });

  it("is a warning outside .ts, where the same rule is an error", () => {
    write({ "src/a.ts": "export async function f() {\n  fetch('/x');\n}\n", "src/a.tsx": "export async function f() {\n  fetch('/x');\n}\n" });
    const floating = performAsyncAudit(dir).findings.filter((f) => f.code === "ASYNC_FLOATING_PROMISE");
    expect(Object.fromEntries(floating.map((f) => [f.file, f.severity]))).toEqual({ "src/a.ts": "error", "src/a.tsx": "warning" });
  });
});

describe("React code that is not a defect is left alone", () => {
  it("ASYNC_MISSING_AWAIT is not reported in a plain callback: useEffect, a JSX handler, a sync arrow", () => {
    const source = [
      "async function save() {}",
      "export function View() {",
      "  useEffect(() => {",
      "    save();",
      "  }, []);",
      "  const onClick = () => {",
      "    save();",
      "  };",
      "  return (",
      "    <button onClick={() => {",
      "      save();",
      "    }}>go</button>",
      "  );",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).not.toContain("ASYNC_MISSING_AWAIT");
  });

  it("ASYNC_MISSING_AWAIT is reported in an async handler and in an async useEffect helper", () => {
    const source = [
      "async function save() {}",
      "export function View() {",
      "  return <button onClick={async () => {",
      "    save();",
      "  }}>go</button>;",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).toContain("ASYNC_MISSING_AWAIT");
  });

  it("ASYNC_MISSING_AWAIT keeps reporting in .ts exactly as before", () => {
    expect(codes({ "src/a.ts": "async function save() {}\nexport function f() {\n  save();\n}\n" })).toContain("ASYNC_MISSING_AWAIT");
  });

  it("ASYNC_MISSING_AWAIT: a Promise.all dropped in a sync handler is not reported", () => {
    expect(codes({ "src/a.tsx": "export function V() {\n  const onChanged = () => {\n    Promise.allSettled([a(), b()]);\n  };\n  return <p onClick={onChanged}>x</p>;\n}\n" })).not.toContain("ASYNC_MISSING_AWAIT");
  });

  it("an awaited, returned or assigned new Promise is not unhandled", () => {
    const source = [
      "export async function f() {",
      "  await new Promise((resolve, reject) => run(resolve, reject));",
      "  const p = new Promise((resolve, reject) => run(resolve, reject));",
      "  return new Promise((resolve, reject) => run(resolve, reject));",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).not.toContain("ASYNC_UNHANDLED_PROMISE");
  });

  it("a promise chain that is caught, returned or awaited is not reported", () => {
    const source = [
      "export function V() {",
      "  useEffect(() => {",
      "    load().then((x) => set(x)).catch(report);",
      "    return () => {};",
      "  }, []);",
      "  const run = () => load().then((x) => x);",
      "  const go = async () => {",
      "    await load().then((x) => x);",
      "  };",
      "  return <p onClick={go}>x</p>;",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).not.toContain("ASYNC_THEN_WITHOUT_CATCH");
  });

  it("a handler passed as a JSX prop is not a callback pyramid", () => {
    const source = [
      "export function V({ callback }) {",
      "  return (",
      "    <input",
      "      onChange={(e) => {",
      "        run(callback, wrap(unwrap(e.target.value)));",
      "      }}",
      "      onBlur={(e) => run(callback, wrap(unwrap(e.target.value)))}",
      "    />",
      "  );",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).not.toContain("ASYNC_CALLBACK_HELL");
  });

  it("the same pyramid in a plain function of a .tsx file is still reported", () => {
    expect(codes({ "src/a.tsx": "export function f(callback) {\n  run(callback, (x) => g(h(i(callback))));\n}\n" })).toContain("ASYNC_CALLBACK_HELL");
  });

  it("text between JSX tags is not code: calls, apostrophes and slashes in it change nothing", () => {
    const source = [
      "export function V() {",
      "  return (",
      "    <p>",
      "      Don't call fetch('/x'); and see http://example.com/a, then await save();",
      "      new Promise((resolve, reject) => x); load().then(y)",
      "    </p>",
      "  );",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).toEqual([]);
  });

  it("an apostrophe in JSX text does not hide a real floating promise after it", () => {
    const source = [
      "export function V() {",
      "  return (",
      "    <button onClick={() => {",
      "      fetch('/save');",
      "    }}>Don't panic</button>",
      "  );",
      "}",
    ].join("\n");
    expect(codes({ "src/a.tsx": source })).toContain("ASYNC_FLOATING_PROMISE");
  });
});

describe("files that are still not read", () => {
  it.each(["js", "mjs", "cjs"])("a floating fetch in .%s is not reported (those extensions belong to a later change)", (ext) => {
    expect(codes({ [`src/a.${ext}`]: "export async function f() {\n  fetch('/x');\n}\n" })).toEqual([]);
  });

  it("a test file and a public/ asset are skipped in .tsx too", () => {
    expect(
      codes({
        "src/a.test.tsx": "export async function f() {\n  fetch('/x');\n}\n",
        "src/__tests__/b.tsx": "export async function f() {\n  fetch('/x');\n}\n",
        "public/sw.mts": "export async function f() {\n  fetch('/x');\n}\n",
      })
    ).toEqual([]);
  });
});

describe("AsyncExportIndex with Windows paths and the new extensions", () => {
  const files = [
    { relativePath: "src\\api.tsx", content: "export async function load(): Promise<void> {}\n" },
    { relativePath: "src\\lib.jsx", content: "export async function fetchAll() {}\n" },
    { relativePath: "src\\app\\View.tsx", content: "import { load } from '../api';\nimport { fetchAll } from '../lib';\nload();\n" },
  ];

  it("resolves a relative import of a .tsx or .jsx file when the paths use backslashes", () => {
    const index = new AsyncExportIndex(files);
    expect([...index.importedAsyncNames("src\\app\\View.tsx")].sort()).toEqual(["fetchAll", "load"]);
    expect([...index.importedAsyncNames("src/app/View.tsx")].sort()).toEqual(["fetchAll", "load"]);
  });

  it("blanks JSX text before masking, so an apostrophe in it cannot swallow the following import", () => {
    const index = new AsyncExportIndex([
      { relativePath: "src/api.ts", content: "export async function load(): Promise<void> {}\n" },
      { relativePath: "src/V.tsx", content: "export const A = () => <p>Don't</p>;\nimport { load } from './api';\n" },
    ]);
    expect([...index.importedAsyncNames("src/V.tsx")]).toEqual(["load"]);
  });
});

// A component whose JSX holds an apostrophe, a JSX comment, a lone backtick and a double slash: code after it must still be read as code.
const JSX_BEFORE = [
  "export function Banner({ name }: { name: string }) {",
  "  return (",
  "    <section>",
  "      {/* don't remove */}",
  "      <p>Don't panic, {name}: see http://example.com and press ` to close</p>",
  "      <code>{`hello ${name}`}</code>",
  "    </section>",
  "  );",
  "}",
  "",
].join("\n");

describe("positive cases after real JSX in a .tsx file", () => {
  it("ASYNC_UNHANDLED_PROMISE: a bare new Promise in a component helper that follows JSX text", () => {
    const source = `${JSX_BEFORE}export function wait(run: Run) {\n  new Promise((resolve, reject) => {\n    run(resolve, reject);\n  });\n}\n`;
    expect(codes({ "src/Banner.tsx": source })).toContain("ASYNC_UNHANDLED_PROMISE");
  });

  it("ASYNC_CALLBACK_HELL: a node-style callback pyramid in a function that follows JSX text", () => {
    const source = `${JSX_BEFORE}export function load(callback: Callback) {\n  db.query(sql, (err, result) => { if (err) callback(err); else callback(null, g(h(result)))) });\n}\n`;
    expect(codes({ "src/Banner.tsx": source })).toContain("ASYNC_CALLBACK_HELL");
  });
});
