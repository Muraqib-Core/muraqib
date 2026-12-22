import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-matrix-"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "matrix", version: "1.0.0" }));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

type Place = "useEffect body" | "event handler" | "async function" | "top level";

/** One dropped `fetch(...)` (a certain promise, reported in every extension) in each place a call can be. */
const SOURCES: Record<Place, string> = {
  "useEffect body": 'import { useEffect } from "react";\nexport function V() {\n  useEffect(() => {\n    fetch("/x");\n  }, []);\n}\n',
  "event handler": 'export function V() {\n  const onClick = () => {\n    fetch("/x");\n  };\n  return onClick;\n}\n',
  "async function": 'export async function load() {\n  fetch("/x");\n}\n',
  "top level": 'fetch("/x");\n',
};

const VOID_STYLE = ["void fetch()", "fetch().catch(handleError)", "Do not make the callback async"];

function run(ext: string, place: Place): ReturnType<typeof performAsyncAudit>["findings"] {
  const file = path.join(dir, "src", `a.${ext}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, SOURCES[place]);
  return performAsyncAudit(dir).findings.filter((f) => f.code === "ASYNC_FLOATING_PROMISE");
}

describe("advice for a dropped promise by file type and place", () => {
  describe.each(["ts", "tsx", "jsx"])(".%s", (ext) => {
    it.each(["useEffect body", "event handler"] as const)("%s: the void / .catch() advice, never async", (place) => {
      const [finding] = run(ext, place);
      expect(finding?.code).toBe("ASYNC_FLOATING_PROMISE");
      for (const part of VOID_STYLE) expect(finding?.recommendation).toContain(part);
      expect(finding?.recommendation).not.toMatch(/use async\/await/i);
    });

    it("async function: the general await advice (no override)", () => {
      const [finding] = run(ext, "async function");
      expect(finding?.code).toBe("ASYNC_FLOATING_PROMISE");
      expect(finding?.recommendation).toBeUndefined();
    });

    it("top level: the general await advice (top-level await is legal in a module)", () => {
      const [finding] = run(ext, "top level");
      expect(finding?.code).toBe("ASYNC_FLOATING_PROMISE");
      expect(finding?.recommendation).toBeUndefined();
    });
  });

  describe(".js (a warning there)", () => {
    it.each(["useEffect body", "event handler"] as const)("%s: the void / .catch() advice, never async", (place) => {
      const [finding] = run("js", place);
      expect(finding?.code).toBe("ASYNC_FLOATING_PROMISE");
      expect(finding?.severity).toBe("warning");
      for (const part of VOID_STYLE) expect(finding?.recommendation).toContain(part);
    });

    it("async function: the general await advice", () => {
      expect(run("js", "async function").map((f) => [f.code, f.severity, f.recommendation])).toEqual([["ASYNC_FLOATING_PROMISE", "warning", undefined]]);
    });

    it("top level: a certain promise is reported as a warning (the general advice, which CommonJS cannot follow with a bare await)", () => {
      expect(run("js", "top level").map((f) => [f.code, f.severity])).toEqual([["ASYNC_FLOATING_PROMISE", "warning"]]);
    });
  });

  it("the .tsx issue the report shows carries the specific recommendation", async () => {
    run("tsx", "useEffect body");
    const { AsyncGuard } = await import("../../../src/core/async-guard.js");
    const result = await new AsyncGuard({ targetPath: dir }).execute();
    expect(result.issues[0]?.recommendation).toContain("void fetch()");
    expect(result.issues[0]?.recommendation).not.toContain("Use async/await");
  });
});

describe("a local or imported async function called bare in a plain callback outside .ts (documented limit)", () => {
  it.each(["tsx", "jsx"])("is deliberately not reported in .%s, while the same call in .ts is, with the void advice", (ext) => {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "api.ts"), "export async function fetchUsers(): Promise<void> {}\n");
    const body = 'import { useEffect } from "react";\nimport { fetchUsers } from "./api";\nexport function V() {\n  useEffect(() => {\n    fetchUsers();\n  }, []);\n}\n';
    fs.writeFileSync(path.join(dir, "src", `V.${ext}`), body);
    fs.writeFileSync(path.join(dir, "src", "V2.ts"), body);
    const found = performAsyncAudit(dir).findings.filter((f) => f.code === "ASYNC_MISSING_AWAIT");
    expect(found.map((f) => f.file)).toEqual(["src/V2.ts"]);
    expect(found[0]?.recommendation).toContain("void fetchUsers()");
  });
});
