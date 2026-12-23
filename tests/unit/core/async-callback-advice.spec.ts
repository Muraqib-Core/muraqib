import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AsyncGuard, performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-advice-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function findings(name: string, content: string): ReturnType<typeof performAsyncAudit>["findings"] {
  const full = path.join(dir, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return performAsyncAudit(dir).findings;
}

const HOOK = [
  'import { useEffect } from "react";',
  "async function fetchUsers(): Promise<void> {}",
  "export function useUsers(): void {",
  "  useEffect(() => {",
  "    fetchUsers();",
  "  }, []);",
  "}",
  "",
].join("\n");

describe("advice for a dropped call inside a plain callback in a .ts file", () => {
  it("shows the void style, not an await that is invalid there", () => {
    const [finding] = findings("src/useUsers.ts", HOOK);
    expect(finding?.code).toBe("ASYNC_MISSING_AWAIT");
    expect(finding?.recommendation).toContain("void fetchUsers()");
    expect(finding?.recommendation).toContain("fetchUsers().catch(handleError)");
    expect(finding?.recommendation).toContain("`await` is a syntax error");
    expect(finding?.recommendation).toContain("Do not make the callback async");
  });

  it("uses the callee as written, a method included", () => {
    const [method] = findings("src/a.ts", 'export function f(): void {\n  items.forEach(() => {\n    axios.get("/x");\n  });\n}\n');
    expect(method?.code).toBe("ASYNC_FLOATING_PROMISE");
    expect(method?.recommendation).toContain("void axios.get()");
    const plain = findings("src/b.ts", 'export function g(): void {\n  items.forEach(() => {\n    fetch("/x");\n  });\n}\n').find((f) => f.file === "src/b.ts");
    expect(plain?.recommendation).toContain("void fetch()");
  });

  it("the same call inside an async function keeps the general advice (await is right there)", () => {
    const [finding] = findings("src/c.ts", "async function fetchUsers(): Promise<void> {}\nexport async function load(): Promise<void> {\n  fetchUsers();\n}\n");
    expect(finding?.code).toBe("ASYNC_MISSING_AWAIT");
    expect(finding?.recommendation).toBeUndefined();
  });

  it("is also given for the other rules, with what to write for them", () => {
    const [finding] = findings("src/d.ts", "export function f(): void {\n  new Promise((resolve, reject) => {\n    run(resolve, reject);\n  });\n}\n");
    expect(finding?.code).toBe("ASYNC_UNHANDLED_PROMISE");
    expect(finding?.recommendation).toContain(".catch(handleError)");
    expect(finding?.recommendation).toContain("Do not make the callback async");
  });

  it("is only for .ts: a .mts file does not report a call in a plain callback at all", () => {
    expect(findings("src/useUsers.mts", HOOK)).toEqual([]);
  });

  it("reaches the report: the issue's recommendation is the specific advice, other issues keep the general one", async () => {
    findings("src/useUsers.ts", HOOK);
    fs.writeFileSync(path.join(dir, "src/other.ts"), "async function g(): Promise<void> {}\nexport async function h(): Promise<void> {\n  g();\n}\n");
    const result = await new AsyncGuard({ targetPath: dir }).execute();
    const byFile = new Map(result.issues.map((issue) => [issue.location?.file, issue.recommendation]));
    expect(byFile.get("src/useUsers.ts")).toContain("void fetchUsers()");
    expect(byFile.get("src/other.ts")).toBe("Use async/await and proper error handling");
  });
});
