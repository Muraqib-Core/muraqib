import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { createPlan } from "../../../../src/agent-v2/planner.js";
import type { PlanStep } from "../../../../src/agent-v2/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../support.js";
import { hashTree } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-then-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  writeProjectFile(root, "tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } }));
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
}

const thenSteps = async (root: string): Promise<PlanStep[]> => (await createPlan({ projectRoot: root })).steps.filter((s) => s.code === "ASYNC_THEN_WITHOUT_CATCH");
const read = (root: string, file: string): string => readFileSync(join(root, file), "utf-8");
const apply = (root: string): ReturnType<typeof runFixSession> => runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });

const REACT = [
  "import { useEffect, useState } from 'react';",
  "export function List(): null {",
  "  const [items, setItems] = useState<string[]>([]);",
  "  useEffect(() => {",
  "    fetch('/api/items').then((r) => r.json()).then(setItems);",
  "  }, []);",
  "  return null;",
  "}",
  "",
].join("\n");

const EXPRESS = [
  "import express from 'express';",
  "const app = express();",
  "app.get('/users', (req, res) => {",
  "  fetch('https://example.com/users')",
  "    .then((r) => r.json())",
  "    .then((users) => res.json(users));",
  "});",
  "",
].join("\n");

describe("a .then chain nobody handles", () => {
  test("is planned as auto-fixable in a React effect and an Express handler", async () => {
    const root = project({ "src/List.tsx": REACT, "src/server.ts": EXPRESS });
    const steps = await thenSteps(root);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) expect(step, `${step.file}:${step.line}`).toMatchObject({ fixClass: "floating-promise", autoFixable: true });
  });

  test("gets a logging .catch(), keeps its formatting, and passes verification", async () => {
    const root = project({ "src/List.tsx": REACT, "src/server.ts": EXPRESS });
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.outcomes.length).toBeGreaterThan(0);
    for (const outcome of result.outcomes) expect(outcome.status, outcome.fix.title).toBe("verified");
    expect(result.patch).toContain("+    fetch('/api/items').then((r) => r.json()).then(setItems).catch((error: unknown) => { console.error(error); });");
    expect(result.patch).toContain("+    .then((users) => res.json(users))\n+    .catch((error: unknown) => { console.error(error); });");
  });

  test("a second run changes nothing", async () => {
    const root = project({ "src/List.tsx": REACT, "src/server.ts": EXPRESS });
    const first = await apply(root);
    expect(first.outcomes.every((o) => o.status === "applied")).toBe(true);
    expect(await thenSteps(root)).toEqual([]);
    const before = hashTree(root);
    const second = await apply(root);
    expect(second.outcomes).toEqual([]);
    expect(hashTree(root)).toBe(before);
  });

  test("CRLF stays CRLF everywhere", async () => {
    const root = project({ "src/server.ts": EXPRESS.replace(/\n/g, "\r\n") });
    await apply(root);
    const text = read(root, "src/server.ts");
    expect(text).toContain("\r\n    .catch((error: unknown) => { console.error(error); });\r\n");
    expect(text.replace(/\r\n/g, "")).not.toMatch(/\n/);
  });

  test("a .jsx file gets a handler without a type annotation", async () => {
    const jsx = "export function List() {\n  useEffect(() => {\n    fetch('/a').then((r) => r.json()).then(setItems);\n  }, []);\n  return null;\n}\n";
    const root = project({ "src/List.jsx": jsx });
    await apply(root);
    const text = read(root, "src/List.jsx");
    expect(text).toContain(".catch((error) => { console.error(error); })");
    expect(text).not.toContain("unknown");
  });

  test("Windows-style paths in the issue are screened the same way", async () => {
    const root = project({ "src/server.ts": "export function f(): void {\n  return load().then(use);\n}\n" });
    const fixer = DEFAULT_FIXERS.find((f) => f.fixClass === "floating-promise");
    const reason = fixer?.screen?.({ id: "x", module: "async-guard", code: "ASYNC_THEN_WITHOUT_CATCH", severity: "warning", title: "t", message: "m", tags: [], file: "src\\server.ts", line: 2 }, root);
    expect(reason).toMatch(/returned/);
  });
});

describe("the shapes that stay manual", () => {
  const SHAPES: ReadonlyArray<[string, string, RegExp]> = [
    ["a ternary", "export function f(ok: boolean): void {\n  ok ? load().then(use) : null;\n}\n", /ternary or logical/],
    ["a logical and", "export function f(ok: boolean): void {\n  ok && load().then(use);\n}\n", /ternary or logical/],
    ["an assignment", "export function f(): void {\n  let p;\n  p = load().then(use);\n}\n", /assigned/],
    ["a two-argument then", "export function f(): void {\n  load().then(use, fail).then(done);\n}\n", /handles a rejection in part/],
  ];

  test.each(SHAPES)("%s: the reason is in the plan and fix leaves the file alone", async (_name, source, reason) => {
    const root = project({ "src/a.ts": `declare function load(): Promise<number>;\ndeclare function use(x: number): void;\ndeclare function fail(e: unknown): void;\ndeclare function done(x: unknown): void;\n${source}` });
    const steps = await thenSteps(root);
    // A returned, assigned or argument chain is not reported by the audit at all; the ones that are reported must be manual here.
    for (const step of steps) {
      expect(step.autoFixable).toBe(false);
      expect(step.fixClass).toBe("manual");
      expect(step.reasons.join(" ")).toMatch(reason);
    }
    const before = hashTree(root);
    await apply(root);
    expect(hashTree(root)).toBe(before);
  });

  test("a chain that is the body of an arrow function inside a ternary stays manual with a reason (shape seen in strapi)", async () => {
    const source = [
      "declare const flag: boolean;",
      "declare const dbQuery: { load(a: string): Promise<string>; loadPages(a: string): Promise<string> };",
      "export const loadRelations = flag",
      "  ? (a: string) => dbQuery.loadPages(a)",
      "  : (a: string) =>",
      "      dbQuery",
      "        .load(a)",
      "        // keep the array",
      "        .then((res) => [res]);",
      "",
    ].join("\n");
    const root = project({ "src/a.ts": source });
    const steps = await thenSteps(root);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.autoFixable).toBe(false);
      expect(step.reasons.join(" ")).toMatch(/not a statement of its own|ternary or logical|arrow function/);
    }
    const before = hashTree(root);
    await apply(root);
    expect(hashTree(root)).toBe(before);
  });
});
