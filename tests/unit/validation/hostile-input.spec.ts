import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { DockerGuard } from "../../../src/core/docker-guard.js";
import { blankJsxText } from "../../../src/utils/jsx-text.js";
import { scanProjectFiles } from "../../../src/utils/file-scanner.js";

describe("broken and unusual project files", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "muraqib-hostile-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("docker-guard checks the Dockerfile when package.json is not valid JSON", async () => {
    writeFileSync(join(dir, "package.json"), "{oops");
    writeFileSync(join(dir, "Dockerfile"), "FROM node:latest\n");
    const result = await new DockerGuard({ projectRoot: dir }).execute();
    expect(result.issues.length).toBeGreaterThan(0);
  });

  test("JSX nested far beyond real code does not overflow the stack", () => {
    const source = `export const x = (\n${"<a>\n".repeat(9000)}${"</a>\n".repeat(9000)});`;
    expect(blankJsxText(source)).toHaveLength(source.length);
  });

  test.skipIf(process.platform === "win32")("a named pipe among the sources is skipped instead of waited on", () => {
    execFileSync("mkfifo", [join(dir, "pipe.ts")]);
    writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
    expect(scanProjectFiles(dir, ["ts"]).map((file) => file.relativePath)).toEqual(["a.ts"]);
  });
});
