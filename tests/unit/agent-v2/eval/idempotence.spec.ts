import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { writeProject } from "../../../../src/agent-v2/eval/run.js";
import { buildEvalProjects } from "../../../../src/agent-v2/eval/projects.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";

vi.setConfig({ testTimeout: 300_000 });

/** Hash of every file under `root` except `.git` and `node_modules` (the latter is a link to this package's compiler, not project content). */
function treeHash(root: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (name === ".git" || name === "node_modules") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else hash.update(full.slice(root.length)).update(readFileSync(full));
    }
  };
  walk(root);
  return hash.digest("hex");
}

describe("running the fixers twice", () => {
  test.each(buildEvalProjects().map((p) => [p.id, p] as const))("%s: the second run changes nothing", async (_id, project) => {
    const root = writeProject(project);
    try {
      const options = { projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true } as const;
      await runFixSession(options);
      const once = treeHash(root);
      const again = await runFixSession(options);
      expect(again.outcomes.filter((o) => o.status === "applied").map((o) => o.fix.title)).toEqual([]);
      expect(treeHash(root)).toBe(once);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
