import { afterEach, beforeEach, describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DependencyGuard, performDependencyAudit } from "../../../src/core/dependency-guard.js";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "type-only-audit-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

describe("dependency audit with type-only cycles", () => {
  const files = {
    "package.json": '{ "name": "p", "version": "1.0.0" }',
    "src/a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
    "src/b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
  };

  test("a type-only cycle is dropped and counted, even when the project has no typescript", async () => {
    write(files);
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.issues.some((issue) => issue.code === "DEPENDENCY_CIRCULAR")).toBe(false);
    expect(result.message).toBe("No dependency issues detected; 1 import cycle(s) that exist only in types were ignored");
  });

  test("the typescript installed in the audited project is never executed", async () => {
    const marker = path.join(root, "executed.txt");
    const malicious = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "executed");\n`;
    write(files);
    for (const name of ["typescript", "@typescript/typescript6"]) {
      write({
        [`node_modules/${name}/package.json`]: `{ "name": "${name}", "version": "6.0.3", "main": "index.js" }`,
        [`node_modules/${name}/index.js`]: malicious,
      });
    }
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(performDependencyAudit(root).circularDependencies).toEqual([]);
    expect(result.issues.some((issue) => issue.code === "DEPENDENCY_CIRCULAR")).toBe(false);
    expect(fs.existsSync(marker)).toBe(false);
  });
});
