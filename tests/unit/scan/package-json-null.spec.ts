import { describe, test, beforeAll, afterAll } from "vitest";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CompatibilityEngine } from "../../../src/scan/scanners/compatibility/compatibility-engine.js";
import { createProjectContext } from "../../../src/scan/core/context/project-context.js";

describe("package.json that parses to a non-object", () => {
  let root = "";
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-null-"));
  });
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  for (const body of ["null", "[]", "42", '"text"']) {
    test(`${body} yields an empty compatibility result and an empty context`, async () => {
      fs.writeFileSync(path.join(root, "package.json"), body);
      const result = await new CompatibilityEngine().scan({ projectPath: root, files: [] });
      assert.equal(result.status, "success");
      assert.deepEqual(result.findings, []);
      const context = createProjectContext(root);
      assert.deepEqual(context.dependencies, {});
    });
  }

  test("an object package.json is still read", () => {
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { zod: "^3.0.0" } }));
    assert.deepEqual(createProjectContext(root).dependencies, { zod: "^3.0.0" });
  });
});
