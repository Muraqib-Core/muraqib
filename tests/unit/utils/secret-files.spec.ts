import { execFileSync } from "node:child_process";
import { symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { listSecretFiles, MAX_SECRET_FILE_BYTES, readSecretFile } from "../../../src/utils/secret-files.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (): string => {
  const root = makeTmpProject();
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

const names = (root: string): string[] => listSecretFiles(root).map((f) => f.relativePath);
const git = (root: string, ...args: string[]): void => {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
};

describe("listSecretFiles", () => {
  const files = ["config/a.json", "public/index.html", ".github/workflows/ci.yml", ".env.example", "src/a.min.js"];
  const excluded = [".env", "packages/x/.env.local", "node_modules/p/a.js", "dist/a.js", "package-lock.json", "yarn.lock", "logo.png", "a.js.map"];

  test("lists text files and leaves out dependencies, build output, lockfiles, binaries and env files", () => {
    const root = project();
    for (const file of [...files, ...excluded]) writeProjectFile(root, file, "x\n");
    expect(names(root)).toEqual([...files].sort((a, b) => a.localeCompare(b)));
  });

  test("in a git repository lists tracked and untracked files, not ignored ones", () => {
    const root = project();
    git(root, "init", "-q");
    writeProjectFile(root, "tracked.json", "x\n");
    writeProjectFile(root, "forced.json", "x\n");
    writeProjectFile(root, "untracked.yml", "x\n");
    writeProjectFile(root, "local.json", "x\n");
    writeProjectFile(root, ".gitignore", "local.json\nforced.json\n");
    git(root, "add", "tracked.json");
    git(root, "add", "-f", "forced.json");
    expect(names(root)).toEqual([".gitignore", "forced.json", "tracked.json", "untracked.yml"]);
  });
});

describe("readSecretFile", () => {
  const read = (root: string, name: string): ReturnType<typeof readSecretFile> => readSecretFile({ path: join(root, name), relativePath: name });

  test("reads UTF-16 text", () => {
    const root = project();
    writeProjectFile(root, "a.json", "");
    writeProjectFile(root, "a.json", "\u0000a\u0000b");
    expect(read(root, "a.json")).toEqual({ text: "ab", binary: false });
  });

  test("marks content with NUL bytes in an unknown file type as binary", () => {
    const root = project();
    writeProjectFile(root, "blob", "a\u0000b");
    expect(read(root, "blob")).toEqual({ text: "ab", binary: true });
  });

  test("says why a file was not searched", () => {
    const root = project();
    writeProjectFile(root, "big.json", "x".repeat(MAX_SECRET_FILE_BYTES + 1));
    writeProjectFile(root, "gone.json", "x");
    unlinkSync(join(root, "gone.json"));
    expect(read(root, "big.json")).toEqual({ skipped: "tooLarge" });
    expect(read(root, "gone.json")).toEqual({ missing: true });
  });

  test.skipIf(process.platform === "win32")("reports a broken link as unreadable", () => {
    const root = project();
    symlinkSync(join(root, "nowhere"), join(root, "link.json"));
    expect(read(root, "link.json")).toEqual({ skipped: "unreadable" });
  });
});
