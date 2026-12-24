import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

vi.mock("../../../src/scan/scanners/dependency/osv-client.js", () => ({
  queryOsv: vi.fn(),
  queryOsvBatch: vi.fn(),
}));

import { queryOsv, queryOsvBatch } from "../../../src/scan/scanners/dependency/osv-client.js";
import { OsvScanner } from "../../../src/scan/scanners/dependency/osv-engine.js";
import { readLockedPackages } from "../../../src/scan/scanners/dependency/installed-packages.js";

const BERRY = `__metadata:
  version: 8

"a@workspace:packages/a":
  version: 0.0.0-use.local
  resolution: "a@workspace:packages/a"

"alias@npm:real@^2.0.0":
  version: 2.1.0
  resolution: "real@npm:2.1.0"

"lodash@npm:^4.17.0":
  version: 4.18.1
  resolution: "lodash@npm:4.18.1"

"minimist@npm:1.2.0":
  version: 1.2.0
  resolution: "minimist@npm:1.2.0"

"patched@patch:patched@npm%3A3.0.0#./x.patch":
  version: 3.0.0
  resolution: "patched@patch:patched@npm%3A3.0.0#./x.patch::hash=1"
`;

describe("OsvScanner with a lockfile", () => {
  let dir = "";
  const write = (file: string, text: string): void => fs.writeFileSync(path.join(dir, file), text);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-osv-lock-"));
    write("package.json", JSON.stringify({ workspaces: ["packages/*"], dependencies: { lodash: "^4.17.0", a: "workspace:*" } }));
    write("yarn.lock", BERRY);
    vi.mocked(queryOsv).mockReset().mockResolvedValue({ status: "success", data: { vulns: [{ id: "GHSA-a" }] } });
    vi.mocked(queryOsvBatch)
      .mockReset()
      .mockImplementation(async (packages) => ({ status: "success", vulnerable: packages.map((p) => p.name !== "real") }));
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const scan = () => new OsvScanner().scan({ projectPath: dir, files: ["package.json"] });

  test("reads real names and versions, including aliases and patches, and no workspace", () => {
    const names = readLockedPackages(dir)?.packages.map((p) => `${p.name}@${p.version}`);
    expect(names).toEqual(["lodash@4.18.1", "minimist@1.2.0", "patched@3.0.0", "real@2.1.0"]);
  });

  test("checks the locked version, not the declared range, and reports transitive packages", async () => {
    const result = await scan();
    expect(result.status).toBe("success");
    expect(result.findings.map((f) => [f.key, f.location?.file, f.dependencyProblem?.dependencyType])).toEqual([
      ["lodash", "package.json", "dependencies"],
      ["minimist@1.2.0", "yarn.lock", "transitive"],
      ["patched@3.0.0", "yarn.lock", "transitive"],
    ]);
    expect(result.findings[0]?.dependencyProblem?.installedVersion).toBe("4.18.1");
    expect(queryOsv).not.toHaveBeenCalledWith("real", "2.1.0");
  });

  test("fails, without one query per package, when the batch query fails", async () => {
    vi.mocked(queryOsvBatch).mockResolvedValue({ status: "timeout", error: "slow" });
    expect(await scan()).toMatchObject({ status: "failed", error: "slow" });
    expect(queryOsv).not.toHaveBeenCalled();
  });

  test("asks package by package when the endpoint has no batch query", async () => {
    vi.mocked(queryOsvBatch).mockResolvedValue({ status: "unsupported" });
    await scan();
    expect(queryOsv).toHaveBeenCalledTimes(4);
  });
});
