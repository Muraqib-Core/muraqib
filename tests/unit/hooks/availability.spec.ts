import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { canHookRunMuraqib } from "../../../src/hooks/availability.js";
import { DEFAULT_BIN } from "../../../src/hooks/hook-script.js";

const tempDir = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-avail-"));

function file(root: string, relative: string, mode = 0o755): string {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "#!/bin/sh\n", { mode });
  return path.dirname(full);
}

const check = (gitRoot: string, dirs: string[], extra: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = process.platform): boolean =>
  canHookRunMuraqib(gitRoot, DEFAULT_BIN, { PATH: dirs.join(path.delimiter), ...extra }, platform);

describe("canHookRunMuraqib", () => {
  test("false when there is neither a project binary nor one on PATH", () => {
    expect(check(tempDir(), [tempDir()])).toBe(false);
    expect(canHookRunMuraqib(tempDir(), DEFAULT_BIN, {})).toBe(false);
  });

  test("true for a project-local binary", () => {
    const repo = tempDir();
    file(repo, DEFAULT_BIN);
    expect(check(repo, [])).toBe(true);
  });

  test("true for a global install on PATH", () => {
    expect(check(tempDir(), [file(tempDir(), "bin/muraqib")])).toBe(true);
  });

  // npx, `npm exec`, `npm run`, pnpm dlx and bunx add `node_modules/.bin` folders to PATH that a later `git commit` does not have.
  test.each(["_npx/0a1b2c/node_modules/.bin/muraqib", "pnpm/dlx/abc/node_modules/.bin/muraqib", "project/node_modules/.bin/muraqib"])(
    "false when PATH only has the temporary %s",
    (relative) => {
      expect(check(tempDir(), [file(tempDir(), relative)])).toBe(false);
    }
  );

  test("false when PATH only has the temporary `yarn dlx` folder", () => {
    const dir = file(tempDir(), "xfs-1/muraqib");
    expect(check(tempDir(), [dir], { BERRY_BIN_FOLDER: dir })).toBe(false);
  });

  test("a directory called muraqib is not a binary", () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, "muraqib"));
    expect(check(tempDir(), [dir])).toBe(false);
  });

  test.skipIf(process.platform === "win32")("a file without the executable bit is not a binary", () => {
    expect(check(tempDir(), [file(tempDir(), "bin/muraqib", 0o644)])).toBe(false);
  });

  test("a relative PATH entry is resolved from the repository root, where git runs hooks", () => {
    const repo = tempDir();
    file(repo, "tools/muraqib");
    expect(check(repo, ["tools"])).toBe(true);
  });

  test("on win32 `muraqib.exe` counts, but a lone `.cmd` shim does not (the hook's sh cannot run it by name)", () => {
    expect(check(tempDir(), [file(tempDir(), "bin/muraqib.exe")], {}, "win32")).toBe(true);
    expect(check(tempDir(), [file(tempDir(), "bin/muraqib.cmd")], {}, "win32")).toBe(false);
  });
});
