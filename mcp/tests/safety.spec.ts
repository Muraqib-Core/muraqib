import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { connect } from "./client.js";
import { LEAK, project } from "./fixture.js";

describe("module names", () => {
  test.each([[["secrets"]], [["secret", "nope"]]])("%j is refused, not reported as clean", async (modules) => {
    const client = connect(project({ "a.ts": LEAK }).root);
    const result = await client.call("muraqib_audit", { modules });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/does not mean the project is clean/);
    client.close();
  });

  test("the memory of the server itself is not a finding about the project", async () => {
    const client = connect(project({ "a.ts": LEAK }).root);
    expect((await client.call("muraqib_context")).content[0]!.text).not.toMatch(/"memory"/);
    const all = JSON.parse((await client.call("muraqib_audit")).content[0]!.text);
    expect(all.modules.map((m: { name: string }) => m.name)).not.toContain("memory-guard");
    expect((await client.call("muraqib_audit", { modules: ["memory"] })).isError).toBe(true);
    client.close();
  });

  test("a part of a name works", async () => {
    const client = connect(project({ "a.ts": LEAK }).root);
    const result = await client.call("muraqib_audit", { modules: ["SECRET"] });
    expect(JSON.parse(result.content[0]!.text).total).toBe(1);
    client.close();
  });
});

describe.runIf(process.platform === "win32")("programs planted in the project", () => {
  test("a git.exe in the project is not run by an audit", async () => {
    const p = project({ "a.ts": "export const a = 1;\n" });
    const marker = join(p.root, "planted-ran");
    const preload = join(p.root, "mark.cjs");
    // A copy of Node stands in for the planted program; the preload records that it was started
    copyFileSync(process.execPath, join(p.root, "git.exe"));
    writeFileSync(preload, `if (/git\\.exe$/i.test(process.execPath)) require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");\n`);
    const saved = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = `--require "${preload.replaceAll("\\", "/")}"`;
    try {
      // The threat is real here: without the protection, `git` in that folder is the planted file
      const env = { ...process.env };
      delete env.NoDefaultCurrentDirectoryInExePath;
      // The core's own arguments: `--version` would exit before the preload runs
      const call = `require("node:child_process").spawnSync("git", ["-c", "core.fsmonitor=false", "rev-parse", "HEAD"], { cwd: ${JSON.stringify(p.root)} })`;
      execFileSync(process.execPath, ["-e", call], { env });
      expect(existsSync(marker)).toBe(true);

      execFileSync(process.execPath, ["-e", `require("node:fs").rmSync(${JSON.stringify(marker)})`]);
      const client = connect(p.root);
      await client.call("muraqib_audit", { modules: ["secret"] });
      expect(existsSync(marker)).toBe(false);
      client.close();
    } finally {
      if (saved === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = saved;
    }
  });
});
