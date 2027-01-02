import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../../../src/cli/index.js";
import type { AuditIssue } from "../../../src/core/types.js";

const LOOSE = { compilerOptions: { strict: true, noImplicitAny: false } };
const STRICT = { compilerOptions: { strict: true } };
/** A root package.json with nothing to report. */
const ROOT = { name: "app", private: true, description: "An app", license: "MIT", engines: { node: ">=20" }, scripts: { test: "vitest" } };
const duplicated = (name: string): unknown => ({ lockfileVersion: 3, packages: { [`node_modules/${name}`]: { version: "1.0.0" }, [`node_modules/p/node_modules/${name}`]: { version: "2.0.0" } } });

interface Shape {
  files: Record<string, unknown>;
  /** What the notice names without the option. */
  packages: string[];
  /** What only the option finds, as `severity code file`. */
  nested: string[];
}

/** Small projects with the folder layout of real ones. */
const SHAPES: Record<string, Shape> = {
  "Juice Shop: frontend/ with its own lock file, not a declared workspace": {
    files: {
      "package.json": ROOT,
      "tsconfig.json": STRICT,
      "server.ts": "export {};\n",
      "package-lock.json": { lockfileVersion: 3, packages: {} },
      "frontend/package.json": { name: "frontend", private: true },
      "frontend/package-lock.json": duplicated("rxjs"),
      "frontend/tsconfig.json": LOOSE,
      "frontend/src/main.ts": "export {};\n",
      "test/smoke/package.json": { engines: { node: "14" } },
    },
    packages: ["frontend"],
    nested: ["error CONFIG_UNSAFE_SETTING frontend/tsconfig.json", "info DEPENDENCY_DUPLICATE_PACKAGE frontend/package-lock.json"],
  },
  "Umami: pnpm-workspace.yaml with '**' and exclusions": {
    files: {
      "package.json": ROOT,
      "pnpm-workspace.yaml": "packages:\n  - '**'\n  - '!dist'\n  - '!**/generated'\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "tsconfig.json": STRICT,
      "src/index.ts": "export {};\n",
      "packages/a/b/deep/package.json": { name: "@umami/deep", private: true, engines: { node: "14" } },
      "packages/client/package.json": { name: "@umami/client", private: true },
      "packages/client/src/index.ts": "export {};\n",
      "dist/package.json": { private: true, engines: { node: "14" } },
      "packages/client/generated/package.json": { private: true, engines: { node: "14" } },
      "node_modules/x/package.json": { engines: { node: "14" } },
    },
    packages: ["packages/a/b/deep", "packages/client"],
    nested: ["error COMPATIBILITY_EOL_NODE packages/a/b/deep/package.json", "error compat-node-engine-mismatch packages/a/b/deep/package.json"],
  },
  "Uptime Kuma: packages in extra/, some under an examples folder": {
    files: {
      "package.json": ROOT,
      "tsconfig.json": STRICT,
      "extra/uptime-kuma-push/package.json": { private: true, engines: { node: "14" } },
      "extra/examples/package.json": { private: true, engines: { node: "14" } },
      "extra/push-examples/javascript-fetch/package.json": { engines: { node: "14" } },
      "extra/push-examples/typescript-fetch/package.json": { engines: { node: "14" } },
    },
    packages: ["extra/uptime-kuma-push"],
    nested: ["error COMPATIBILITY_EOL_NODE extra/uptime-kuma-push/package.json", "error compat-node-engine-mismatch extra/uptime-kuma-push/package.json"],
  },
};

describe("--workspaces in the shapes of real projects", () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-shapes-"));
    write(".gitignore", "node_modules\n");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(project, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }

  async function audit(...args: string[]): Promise<{ code: number; text: string }> {
    const output: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...parts: unknown[]) => void output.push(parts.join(" ")));
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => output.push(String(chunk)) > 0);
    const code = await runCli(["audit", "-p", project, "--no-interactive", "--modules", "compatibility,config,dependency", ...args]);
    vi.restoreAllMocks();
    return { code, text: output.join("\n") };
  }

  async function json(...args: string[]): Promise<{ code: number; found: string[]; unchecked: unknown }> {
    const { code, text } = await audit("--json", ...args);
    const report = JSON.parse(text.slice(text.indexOf("{"))) as { modules: Record<string, { issues: AuditIssue[] }>; uncheckedPackages?: unknown };
    const issues = Object.values(report.modules).flatMap((module) => module.issues);
    return { code, found: issues.map((issue) => `${issue.severity} ${issue.code} ${issue.location?.file}`).sort(), unchecked: report.uncheckedPackages };
  }

  it.each(Object.entries(SHAPES))("%s", async (_name, { files, packages, nested }) => {
    for (const [file, content] of Object.entries(files)) write(file, content);

    const count = `${packages.length} ${packages.length === 1 ? "package" : "packages"}`;
    const text = await audit();
    expect(text.text).toContain(`ℹ️ ${count} not checked by compatibility-guard, config-guard (use --workspaces): ${packages.join(", ")}\n`);
    expect(text.code).toBe(0);
    expect(await json()).toEqual({ code: 0, found: [], unchecked: { packages, modules: ["compatibility-guard", "config-guard"] } });

    const withOption = await audit("--workspaces");
    expect(withOption.text).not.toContain("not checked by");
    expect(withOption.code).toBe(1);
    expect(await json("--workspaces")).toEqual({ code: 1, found: nested, unchecked: undefined });
  });
});
