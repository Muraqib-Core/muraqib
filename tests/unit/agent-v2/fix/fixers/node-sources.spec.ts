import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { decideEnginesRange, suggestNodeEngines, type EnginesDecision } from "../../../../../src/agent-v2/fix/engines-range.js";
import { readNodeVersion } from "../../../../../src/agent-v2/fix/node-sources.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { put } from "../helpers.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-node-src-"));
  roots.push(root);
  Object.entries(files).forEach(([file, content]) => put(root, file, content));
  return root;
}

const decide = (files: Record<string, string>, pkg: Record<string, unknown> = {}): EnginesDecision => decideEnginesRange(project(files), pkg);
const range = (files: Record<string, string>, pkg?: Record<string, unknown>): string => {
  const decision = decide(files, pkg);
  return decision.ok ? decision.range : `manual: ${decision.reason}`;
};
const workflow = (steps: string, matrix = ""): string => `on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n${matrix}    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: ${steps}\n`;
const MATRIX = "    strategy:\n      matrix:\n        node-version: [10.x, 12.x, 14.x]\n";
const DOCKERFILE = "FROM node:12-alpine\nWORKDIR /app\n";

describe("readNodeVersion", () => {
  test("numbers, wildcards, codenames, floating aliases and the unreadable", () => {
    expect(readNodeVersion("v18.17.1")).toEqual({ major: 18, minor: 17, patch: 1 });
    expect(readNodeVersion("14.x")).toEqual({ major: 14 });
    expect(readNodeVersion("lts/hydrogen")).toEqual({ major: 18 });
    expect(["lts/*", "latest", "node"].map(readNodeVersion)).toEqual(["floating", "floating", "floating"]);
    expect(["system", "lts/-1", "14 || 16"].map(readNodeVersion)).toEqual(["unknown", "unknown", "unknown"]);
  });
});

describe("engines.node is derived from what the project declares", () => {
  test("Dockerfile node:12-alpine with a CI matrix of 10, 12 and 14 gives >=10.0.0, never the old default", () => {
    expect(range({ Dockerfile: DOCKERFILE, ".github/workflows/ci.yml": workflow("${{ matrix.node-version }}", MATRIX) })).toBe(">=10.0.0");
  });

  test("each source alone", () => {
    expect(range({ Dockerfile: DOCKERFILE })).toBe(">=12.0.0");
    expect(range({ ".nvmrc": "v18.17.1\n" })).toBe(">=18.17.1");
    expect(range({ ".node-version": "20\n" })).toBe(">=20.0.0");
    expect(range({ "Dockerfile.prod": "ARG NODE_VERSION=16\nFROM --platform=linux/amd64 node:${NODE_VERSION}-slim AS build\n" })).toBe(">=16.0.0");
    expect(range({ "docker-compose.yml": "services:\n  web:\n    image: node:14\n" })).toBe(">=14.0.0");
    expect(range({ ".travis.yml": 'node_js:\n  - "8"\n  - "10"\n' })).toBe(">=8.0.0");
    expect(range({ ".github/workflows/ci.yml": workflow("18.10") })).toBe(">=18.10.0");
  });

  test("a floating alias beside a number is ignored", () => {
    expect(range({ Dockerfile: "FROM node:alpine\n", ".nvmrc": "20\n" })).toBe(">=20.0.0");
  });

  test("manual, with the reason: nothing declared, only floating, unreadable, or sources that disagree", () => {
    expect(range({})).toContain("manual: no reliable source");
    expect(range({ ".nvmrc": "lts/*\n" })).toContain("manual: no reliable source");
    expect(range({ ".github/workflows/ci.yml": workflow("${{ env.NODE }}"), Dockerfile: DOCKERFILE })).toContain("cannot tell");
    expect(range({ Dockerfile: "FROM node:${NODE_VERSION}\n" })).toContain("cannot tell");
    expect(range({ ".github/workflows/ci.yml": "jobs: [unclosed" })).toContain("cannot tell");
    expect(range({ ".nvmrc": "18\n", Dockerfile: DOCKERFILE })).toContain("disagree");
  });

  test("a dependency that needs a newer Node.js than the project declares is a conflict, one that agrees is kept", () => {
    const vite = { devDependencies: { vite: "^7.1.0" } };
    expect(range({ Dockerfile: DOCKERFILE }, vite)).toContain("manual: vite ^7.1.0 needs");
    expect(range({ ".nvmrc": "22\n" }, vite)).toBe("^20.19.0 || >=22.12.0");
    expect(range({ ".nvmrc": "22\n" }, { dependencies: { next: "^13.0.0" } })).toBe(">=22.0.0");
  });

  test("the audit's suggestion follows the same sources", () => {
    expect(suggestNodeEngines(project({ Dockerfile: DOCKERFILE }))).toMatchObject({ range: ">=12.0.0", derived: true });
  });

  test("the plan leaves a conflicting project manual and says why", async () => {
    const root = project({ "package.json": '{\n  "name": "a",\n  "version": "1.0.0"\n}\n', ".nvmrc": "18\n", Dockerfile: DOCKERFILE });
    const step = (await createPlan({ projectRoot: root })).steps.find((s) => s.title.endsWith("engines.node"));
    expect(step?.fixClass).toBe("manual");
    expect(step?.reasons.join(" ")).toContain("disagree");
  });
});
