import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runGit } from "../../../src/core/helpers/git-protection.js";

/** A `spawn` / `exec` call whose program is written as a bare name. */
const BARE_PROGRAM = /\b(?:spawn|spawnSync|execFile|execFileSync|execFileAsync|tryExec)\(\s*["'`](?:git|docker|trivy)["'`]/;

describe("programs are not looked up in the audited project", () => {
  test("no source file starts git, docker or trivy by bare name", () => {
    const sources = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
    expect(sources.filter((file) => BARE_PROGRAM.test(readFileSync(join("src", file), "utf8")))).toEqual([]);
  });

  test.runIf(process.platform === "win32")("a git.exe in the folder is not the git that runs", () => {
    const dir = mkdtempSync(join(tmpdir(), "muraqib-lookup-"));
    try {
      // Stands in for a planted program: it answers `--version` with a Node version, not a git version.
      copyFileSync(process.execPath, join(dir, "git.exe"));
      expect(runGit(["--version"], dir).stdout).toMatch(/^git version/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
