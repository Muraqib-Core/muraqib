import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { performConfigAudit } from "../../../src/core/config-guard.js";

// Built from pieces so this file never contains a literal that looks like a real credential.
const RANDOM = ["Zq8rT2", "vLmN4x", "Pw7Kd"].join("");

describe("placeholder words in a tracked example .env", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "muraqib-placeholder-"));
    expect(spawnSync("git", ["init", "-q"], { cwd: dir }).status).toBe(0);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const audit = (file: string, content: string): string[] => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
    expect(spawnSync("git", ["add", "-f", file], { cwd: dir }).status).toBe(0);
    return performConfigAudit(dir)
      .issues.filter((i) => i.file === file)
      .map((i) => `${i.type}:${i.severity}`);
  };

  test.each(["supersecret", "mysecret", "secret", "SuperSecretKey", "password"])("%s is only a tracked file, not an exposed secret", (word) => {
    expect(audit("examples/app/.env", `NEXTAUTH_SECRET=${word}\nGITHUB_ID=\n`)).toEqual(["tracked_env_file:medium"]);
  });

  test("a random value in an example .env is still an exposed secret", () => {
    expect(audit("examples/app/.env", `NEXTAUTH_SECRET=${RANDOM}\n`)).toEqual(["exposed_secret:medium"]);
  });

  test("the same word in the project's own .env is still critical", () => {
    expect(audit(".env", "NEXTAUTH_SECRET=supersecret\n")).toEqual(["exposed_secret:critical"]);
  });
});
