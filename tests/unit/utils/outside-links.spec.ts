import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import { scanProjectFiles } from "../../../src/utils/file-scanner.js";
import { collectSkippedFiles, formatSkippedLine } from "../../../src/utils/skipped-files.js";
import { canSymlink } from "../symlink-support.js";

describe.skipIf(!canSymlink)("symlinks that lead outside the project", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-outside-"));
    project = path.join(base, "project");
    fs.mkdirSync(path.join(project, "src"), { recursive: true });
    fs.mkdirSync(path.join(project, "lib"));
    fs.writeFileSync(path.join(base, "outside.ts"), "export const outside = 1;\n");
    fs.writeFileSync(path.join(base, "outside.env"), "NEXT_PUBLIC_API_SECRET=abcdefgh12345678ijklmnop\n");
    fs.writeFileSync(path.join(project, "lib", "inner.ts"), "export const inner = 1;\n");
    fs.symlinkSync(path.join(base, "outside.ts"), path.join(project, "src", "external.ts"), "file");
    fs.symlinkSync(path.join(project, "lib", "inner.ts"), path.join(project, "src", "internal.ts"), "file");
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("does not scan them, records them, and keeps scanning links that stay inside", async () => {
    const { value, skipped } = await collectSkippedFiles(() => Promise.resolve(scanProjectFiles(project)));
    expect(value.map((f) => f.relativePath).sort()).toEqual(["lib/inner.ts", "src/internal.ts"]);
    expect(skipped).toEqual({ files: 1, reasons: { outsideProject: 1 } });
    expect(formatSkippedLine(skipped)).toBe("1 file(s) skipped (link to a file outside the project: 1)");
  });

  it("scans inside files when a folder above the project root is a link", () => {
    const baseLink = path.join(base, "base-link");
    fs.symlinkSync(base, baseLink, "dir");
    expect(scanProjectFiles(path.join(baseLink, "project")).map((f) => f.relativePath).sort()).toEqual(["lib/inner.ts", "src/internal.ts"]);
  });

  it("scans a project whose root folder is itself a link", async () => {
    const linked = path.join(base, "linked-root");
    fs.symlinkSync(project, linked, "dir");
    const files = scanProjectFiles(linked);
    expect(files.map((f) => f.relativePath).sort()).toEqual(["lib/inner.ts", "src/internal.ts"]);
    expect(files.every((f) => f.path.startsWith(linked))).toBe(true);

    fs.writeFileSync(path.join(project, "config.json"), `{"token": "ghp_${"a1B2".repeat(9)}"}\n`);
    const result = await SecretGuard.forProject({ projectRoot: linked }).execute();
    expect(JSON.stringify(result)).toContain("config.json");
  });

  it.each(["config.json", "src/settings.ts"])("does not search %s for secrets when it is a link to outside", async (name) => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    fs.writeFileSync(path.join(base, "outside-secret"), `{"token": "${token}"}\n`);
    fs.symlinkSync(path.join(base, "outside-secret"), path.join(project, name), "file");
    const guard = SecretGuard.forProject({ projectRoot: project });
    const { value, skipped } = await collectSkippedFiles(() => guard.execute());
    expect(JSON.stringify(value)).not.toContain(name);
    expect(skipped?.reasons.outsideProject).toBeGreaterThan(0);
  });

  it("does not read a root .env file that is a link to outside", async () => {
    fs.symlinkSync(path.join(base, "outside.env"), path.join(project, ".env"), "file");
    const guard = SecretGuard.forProject({ projectRoot: project });
    const { value, skipped } = await collectSkippedFiles(() => guard.execute());
    expect(JSON.stringify(value)).not.toContain("NEXT_PUBLIC_API_SECRET");
    expect(skipped?.reasons.outsideProject).toBeGreaterThan(0);
  });
});
