import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runUpgradePackages } from "../../../src/orchestrator/audit";

describe("runUpgradePackages runs nothing from the audited project", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-upgrade-step-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // A spec with a stray space differs from its normalised form, which used to count as a version change.
  test.each([
    ["a package without a migration", "left-pad", " ^1.3.0"],
    ["a package with a migration codemod", "react", " ^19.0.0"],
  ])("does not run the build script or claim a version change: %s", async (_case, name, spec) => {
    const manifest = JSON.stringify({
      name: "audited",
      version: "1.0.0",
      scripts: { build: "node -e \"require('fs').writeFileSync('built.txt', '')\"" },
      dependencies: { [name]: spec },
    });
    fs.writeFileSync(path.join(dir, "package.json"), manifest);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runUpgradePackages(dir);

    expect(fs.readdirSync(dir)).toEqual(["package.json"]);
    expect(fs.readFileSync(path.join(dir, "package.json"), "utf-8")).toBe(manifest);
    const printed = log.mock.calls.flat().join("\n");
    expect(printed).not.toMatch(/bumped|Safe to commit|sync and update/);
    expect(printed).toContain("No packages were changed");
  });
});
