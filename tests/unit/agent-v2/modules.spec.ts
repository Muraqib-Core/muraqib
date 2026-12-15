import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runAgentCli } from "../../../src/agent-v2/cli.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { KNOWN_MODULES, unknownModuleMessage } from "../../../src/agent-v2/modules.js";
import { makeTmpProject, removeProject, writeProjectFile } from "./support.js";

vi.setConfig({ testTimeout: 120_000 });

describe("unknownModuleMessage", () => {
  test("accepts full names and parts of names, in any case", () => {
    expect(unknownModuleMessage(["secret-guard", "SECRET", " async ", "patterns"])).toBeUndefined();
    expect(unknownModuleMessage([])).toBeUndefined();
  });

  test("names the bad value and lists every valid module", () => {
    const message = unknownModuleMessage(["bogus"]);
    expect(message).toContain("Unknown module: bogus");
    for (const name of KNOWN_MODULES) expect(message).toContain(name);
  });

  test("reports several bad values at once and rejects an empty one", () => {
    expect(unknownModuleMessage(["one", "secret", "two"])).toContain("Unknown modules: one, two");
    expect(unknownModuleMessage([""])).toContain('Unknown module: ""');
  });
});

describe("KNOWN_MODULES", () => {
  test("is exactly the set of modules a real audit runs (fails when v1 adds, renames or removes one)", async () => {
    const root = makeTmpProject("agent-modules-");
    try {
      writeProjectFile(root, "package.json", JSON.stringify({ name: "m", version: "1.0.0" }));
      writeProjectFile(root, "src/a.ts", "export const a = 1;\n");
      const { results } = await collectAuditResults({ projectRoot: root });
      expect([...new Set(results.map((r) => r.module))].sort()).toEqual([...KNOWN_MODULES].sort());
    } finally {
      removeProject(root);
    }
  });
});

describe("plan --module", () => {
  let out: string[];
  let err: string[];
  beforeEach(() => {
    out = [];
    err = [];
    vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c: string | Uint8Array) => (err.push(String(c)), true));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("an unknown module exits 2 with the valid names, and prints no plan", async () => {
    const root = makeTmpProject("agent-modules-cli-");
    try {
      expect(await runAgentCli(["plan", "--project", root, "--module", "bogus"])).toBe(2);
      expect(err.join("")).toContain("Unknown module: bogus. Valid modules: ");
      expect(out.join("")).toBe("");
      expect(out.join("") + err.join("")).not.toContain("Nothing to fix");
    } finally {
      removeProject(root);
    }
  });

  test("a good module still produces a plan (exit 0)", async () => {
    const root = makeTmpProject("agent-modules-cli-");
    try {
      writeProjectFile(root, "package.json", JSON.stringify({ name: "m", version: "1.0.0" }));
      writeProjectFile(root, "src/a.ts", "export const a = 1;\n");
      expect(await runAgentCli(["plan", "--project", root, "--module", "secret"])).toBe(0);
      expect(out.join("")).toContain("Muraqib agent plan");
    } finally {
      removeProject(root);
    }
  });
});
