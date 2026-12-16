import { describe, test, beforeAll, afterAll } from "vitest";
import assert from "node:assert";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { DockerScanner } from "../../../src/scan/scanners/docker/docker-engine.js";
import { toComposeDocument } from "../../../src/scan/scanners/docker/docker-shared.js";

const noDocker = async (): Promise<string> => { throw new Error("docker unavailable"); };

describe("DockerScanner with compose files that carry no services", () => {
  let tmpDir = "";
  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "docker-empty-compose-"));
  });
  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const cases: Array<[string, string]> = [
    ["comments only", "# nothing here yet\n# services: later\n"],
    ["empty file", ""],
    ["only a document marker", "---\n"],
    ["a scalar", "just text\n"],
    ["a sequence", "- a\n- b\n"],
    ["services that is not a mapping", "services: nope\n"],
  ];

  for (const [label, content] of cases) {
    for (const mode of ["without docker", "with docker"] as const) {
      test(`${label} (${mode}) produces no findings and does not throw`, async () => {
        const file = `compose-${label.replace(/\W+/g, "-")}-${mode.replace(/\W+/g, "-")}.yaml`;
        await fs.writeFile(path.join(tmpDir, file), content);
        const scanner = new DockerScanner(mode === "with docker" ? noDocker : undefined);
        const result = await scanner.scan({ projectPath: tmpDir, files: [], composeFiles: [file] });
        assert.deepStrictEqual(result.findings, []);
        assert.ok(result.scannedInputs?.includes(file));
      });
    }
  }

  test("a valid compose file is still analysed", async () => {
    await fs.writeFile(path.join(tmpDir, "compose.yaml"), "services:\n  web:\n    privileged: true\n");
    const result = await new DockerScanner().scan({ projectPath: tmpDir, files: [], composeFiles: ["compose.yaml"] });
    assert.ok(result.findings.some(f => f.code === "PR-02"));
  });

  test("toComposeDocument keeps a services mapping and drops everything else", () => {
    assert.deepStrictEqual(toComposeDocument(null), {});
    assert.deepStrictEqual(toComposeDocument(undefined), {});
    assert.deepStrictEqual(toComposeDocument("text"), {});
    assert.deepStrictEqual(toComposeDocument([1]), {});
    assert.deepStrictEqual(toComposeDocument({ services: null }), {});
    assert.deepStrictEqual(toComposeDocument({ services: [] }), {});
    assert.deepStrictEqual(toComposeDocument({ services: { web: {} } }), { services: { web: {} } });
  });
});
