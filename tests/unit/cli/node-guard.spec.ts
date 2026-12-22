import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "vitest";

/** `bin/node-guard.js` is plain JavaScript outside the compiled sources, so it is loaded by URL and typed here. */
interface NodeGuard {
  satisfiesRange(version: string, range: string): boolean;
  unsupportedNodeMessage(version: string, packageJson: URL | string): string | undefined;
}
const { satisfiesRange, unsupportedNodeMessage } = (await import(pathToFileURL(resolve("bin", "node-guard.js")).href)) as NodeGuard;

const temps: string[] = [];

/** A fake installed package: the real `bin/` next to a `package.json` with the given `engines`. */
function installedPackage(engines: unknown): string {
  const root = mkdtempSync(join(tmpdir(), "muraqib-engines-"));
  temps.push(root);
  cpSync(resolve("bin"), join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fake", type: "module", engines }));
  mkdirSync(join(root, "dist"));
  return root;
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("satisfiesRange", () => {
  test.each([
    ["20.12.0", ">=20.12.0", true],
    ["20.11.9", ">=20.12.0", false],
    ["22.1.0", ">=20.12.0", true],
    ["v18.0.0", ">=20", false],
    ["20.5.0", ">=18 <20", false],
    ["19.9.9", ">=18 <20", true],
    ["16.0.0", "^18 || >=20", true],
    ["16.0.0", ">=18.0.0 <19 || >=20.12.0", false],
    ["20.12.0", ">=18.0.0 <19 || >=20.12.0", true],
    ["20.0.0", ">20.0.0", false],
    ["20.0.0", "<=20.0.0", true],
    ["20.0.0", "=20.0.0", true],
    ["20.0.1", "20.0.0", false],
  ])("%s against %s is %s", (version, range, expected) => {
    expect(satisfiesRange(version, range)).toBe(expected);
  });

  test.each(["^20.12.0", "~20", "20.x", "18 - 22", "lts/*", ""])("a range it cannot read (%j) never blocks", (range) => {
    expect(satisfiesRange("1.0.0", range)).toBe(true);
  });

  test("a version it cannot read never blocks", () => {
    expect(satisfiesRange("nightly", ">=20.12.0")).toBe(true);
  });
});

describe("unsupportedNodeMessage", () => {
  test("names the range, the running version and what to do", () => {
    const root = installedPackage({ node: ">=99.0.0" });
    const message = unsupportedNodeMessage("20.12.0", join(root, "package.json"));
    expect(message).toContain(">=99.0.0");
    expect(message).toContain("20.12.0");
    expect(message).toContain("Install a supported Node.js");
  });

  test("is undefined on a supported version", () => {
    const root = installedPackage({ node: ">=20.12.0" });
    expect(unsupportedNodeMessage("20.12.0", join(root, "package.json"))).toBeUndefined();
  });

  test.each([[undefined], [{}], [{ node: 20 }], [null]])("is undefined when engines is %j", (engines) => {
    const root = installedPackage(engines);
    expect(unsupportedNodeMessage("1.0.0", join(root, "package.json"))).toBeUndefined();
  });

  test("is undefined when package.json cannot be read", () => {
    expect(unsupportedNodeMessage("1.0.0", join(tmpdir(), "muraqib-no-such-dir", "package.json"))).toBeUndefined();
  });

  test("the package's own engines.node accepts the Node.js running these tests", () => {
    expect(unsupportedNodeMessage(process.versions.node, resolve("package.json"))).toBeUndefined();
  });
});

describe("the installed bin files", () => {
  test.each(["muraqib.js", "muraqib-agent.js"])("%s exits 2 with the message on an unsupported Node.js, before loading dist", (file) => {
    const root = installedPackage({ node: ">=99.0.0" });
    const run = spawnSync(process.execPath, [join(root, "bin", file), "--version"], { encoding: "utf8" });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("muraqib needs Node.js >=99.0.0");
    expect(run.stderr).not.toContain("Fatal error");
    expect(run.stdout).toBe("");
  });

  test("muraqib.js goes on to load dist when the version is supported", () => {
    const root = installedPackage({ node: ">=1.0.0" });
    const run = spawnSync(process.execPath, [join(root, "bin", "muraqib.js"), "--version"], { encoding: "utf8" });
    expect(run.stderr).toContain("Fatal error"); // the fake package has an empty dist: the guard let it through
    expect(run.stderr).not.toContain("muraqib needs Node.js");
  });
});
