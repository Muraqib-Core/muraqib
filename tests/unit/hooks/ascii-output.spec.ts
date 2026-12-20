import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initRepo, isolateGit } from "./git-fixture.js";

let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit();
});
afterAll(() => restoreGit());

const hookCli = pathToFileURL(path.resolve("src/hooks/cli.ts")).href;

/** Runs `muraqib hook install` in a real child process (vitest replaces `console`, so a child shows what a pipe gets). */
function install(ascii: string): string {
  const repo = initRepo();
  const script = `import(${JSON.stringify(hookCli)}).then((m) => m.runHookCli(["install"], process.argv[1]))`;
  const result = spawnSync(process.execPath, ["--import", "tsx", "-e", script, repo], {
    encoding: "utf8",
    env: { ...process.env, MURAQIB_ASCII: ascii },
  });
  expect(result.status).toBe(0);
  return result.stdout;
}

describe("muraqib hook output on a console that cannot show emoji", () => {
  it("replaces the check mark with ASCII when MURAQIB_ASCII=1 (what a piped win32 run gets)", () => {
    const text = install("1");
    expect(text).toContain("[ok] pre-commit");
    expect(text).not.toContain("\u2714");
  });

  it("keeps the check mark when MURAQIB_ASCII=0", () => {
    expect(install("0")).toContain("\u2714 pre-commit");
  });
});
