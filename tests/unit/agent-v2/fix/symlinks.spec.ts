import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyEdits, copyProject, linkRefusal, readIfExists, removeCopy, resolveInside } from "../../../../src/agent-v2/fix/project-copy.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { canSymlink } from "../../symlink-support.js";

const UNAWAITED = 'export async function load(): Promise<void> {\n  fetch("/private");\n}\n';
const SESSION_TIMEOUT_MS = 120_000;

describe.skipIf(!canSymlink)("fix and symlinks", () => {
  let base: string;
  let project: string;
  let outside: string;

  const write = (file: string, content: string): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const link = (target: string, at: string): void => {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.symlinkSync(target, at, fs.existsSync(path.resolve(path.dirname(at), target)) && fs.statSync(path.resolve(path.dirname(at), target)).isDirectory() ? "dir" : "file");
  };

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-links-")));
    project = path.join(base, "project");
    outside = path.join(base, "outside");
    write(path.join(project, "package.json"), '{"name":"p","version":"1.0.0"}\n');
    write(path.join(outside, "api.ts"), UNAWAITED);
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("refuses a path with a symlinked component, dangling ones included, but allows a symlinked root", () => {
    write(path.join(project, "lib", "a.ts"), "a");
    link(path.join(outside, "api.ts"), path.join(project, "file.ts"));
    link("lib", path.join(project, "dir"));
    link(path.join(outside, "missing.ts"), path.join(project, "dangling.ts"));
    for (const file of ["file.ts", "dir/a.ts", "dir/new.ts", "dangling.ts"]) {
      expect(() => resolveInside(project, file), file).toThrow(/symbolic link/);
      expect(() => readIfExists(project, file), file).toThrow(/symbolic link/);
    }
    expect(linkRefusal(project, "lib/a.ts")).toBeUndefined();
    link(project, path.join(base, "root-link"));
    expect(readIfExists(path.join(base, "root-link"), "lib/a.ts")).toBe("a");
  });

  it("writes nothing when one of the edits is refused", () => {
    link(path.join(outside, "api.ts"), path.join(project, "file.ts"));
    expect(() => applyEdits(project, [{ file: "new.ts", content: "x" }, { file: "file.ts", content: "x" }])).toThrow(/symbolic link/);
    expect(fs.existsSync(path.join(project, "new.ts"))).toBe(false);
    expect(fs.readFileSync(path.join(outside, "api.ts"), "utf-8")).toBe(UNAWAITED);
  });

  it("copies no link that leads outside the copy and keeps inside links relative", () => {
    write(path.join(project, "lib", "a.ts"), "a");
    link(path.join(project, "lib", "a.ts"), path.join(project, "src", "absolute.ts"));
    link("../lib", path.join(project, "src", "dir"));
    link(path.join(outside, "api.ts"), path.join(project, "src", "external.ts"));
    link(outside, path.join(project, "external-dir"));
    link("nowhere.ts", path.join(project, "src", "broken.ts"));
    link(project, path.join(base, "root-link"));

    for (const root of [project, path.join(base, "root-link")]) {
      const copy = copyProject(root);
      try {
        const real = fs.realpathSync(copy);
        for (const name of ["src/absolute.ts", "src/dir"]) {
          const at = path.join(copy, name);
          expect(path.isAbsolute(fs.readlinkSync(at)), name).toBe(false);
          expect(fs.realpathSync(at).startsWith(`${real}${path.sep}`), name).toBe(true);
        }
        for (const name of ["src/external.ts", "external-dir", "src/broken.ts"]) {
          expect(() => fs.lstatSync(path.join(copy, name)), name).toThrow(/ENOENT/);
        }
      } finally {
        removeCopy(copy);
      }
    }
  });

  it.each(["propose", "apply"] as const)("never changes a file through a link in %s mode", async (mode) => {
    write(path.join(project, "lib", "inner.ts"), UNAWAITED);
    link(path.join(outside, "api.ts"), path.join(project, "src", "api.ts"));
    link("../lib/inner.ts", path.join(project, "src", "inner.ts"));
    const result = await runFixSession({ projectRoot: project, mode, fixers: DEFAULT_FIXERS, approve: () => Promise.resolve(true) });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(outside, "api.ts"), "utf-8")).toBe(UNAWAITED);
    if (mode === "propose") expect(fs.readFileSync(path.join(project, "lib", "inner.ts"), "utf-8")).toBe(UNAWAITED);
    expect(result.patch).not.toContain("src/api.ts");
    expect(result.patch).not.toContain("src/inner.ts");
  }, SESSION_TIMEOUT_MS);

  it("leaves a finding to the person when the file it would edit is a link", async () => {
    write(path.join(outside, "gitignore"), "dist\n");
    write(path.join(project, "src", "use.ts"), "export const key = process.env.API_URL;\n");
    link(path.join(outside, "gitignore"), path.join(project, ".env.example"));
    const result = await runFixSession({ projectRoot: project, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.ok).toBe(true);
    expect(result.skipped.map((s) => s.reason).join("\n")).toMatch(/\.env\.example is a symbolic link/);
    expect(result.patch).not.toContain(".env.example");
    expect(fs.readFileSync(path.join(outside, "gitignore"), "utf-8")).toBe("dist\n");
  }, SESSION_TIMEOUT_MS);
});
