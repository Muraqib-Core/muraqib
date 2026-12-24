import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findApps } from "../../../src/utils/find-apps.js";
import { canSymlink } from "../symlink-support.js";

describe("findApps", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-find-apps-"));
    project = path.join(base, "project");
    fs.mkdirSync(project);
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  /** Writes a file of the project, creating its folders. */
  function write(file: string, content = "{}"): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  it("returns only the root for a single app", () => {
    write("package.json");
    write("src/index.ts", "export {};\n");
    expect(findApps(project)).toEqual(["."]);
  });

  it("returns each app when the root has no package.json", () => {
    write("frontend/package.json");
    write("backend/package.json");
    expect(findApps(project)).toEqual(["backend", "frontend"]);
  });

  it("returns the root first, then the nested apps", () => {
    write("package.json");
    write("frontend/package.json");
    expect(findApps(project)).toEqual([".", "frontend"]);
  });

  it("returns nothing for a project without any package.json", () => {
    write("pom.xml", "<project/>");
    write("src/main/App.java", "class App {}\n");
    expect(findApps(project)).toEqual([]);
  });

  it("returns nothing for a folder that does not exist", () => {
    expect(findApps(path.join(base, "missing"))).toEqual([]);
  });

  it("searches two levels deep and no further", () => {
    write("apps/web/package.json");
    write("apps/group/deep/package.json");
    expect(findApps(project)).toEqual(["apps/web"]);
  });

  it("keeps searching inside a folder that is an app", () => {
    write("backend/package.json");
    write("backend/client/package.json");
    expect(findApps(project)).toEqual(["backend", "backend/client"]);
  });

  it.each(["examples", "tests", "docs", "seeds", "benchmarks", "fixtures", "integration"])("skips %s/ at the root", (dir) => {
    write(`${dir}/package.json`);
    write(`${dir}/demo/package.json`);
    write("backend/package.json");
    expect(findApps(project)).toEqual(["backend"]);
  });

  it("skips tests, examples and docs inside another folder", () => {
    write("backend/tests/package.json");
    write("backend/examples/package.json");
    write("apps/docs/package.json");
    write("apps/web/package.json");
    expect(findApps(project)).toEqual(["apps/web"]);
  });

  it.each(["node_modules", "dist", "build", "out", "coverage", ".next", "vendor", ".github"])("skips %s/ at any level", (dir) => {
    write(`${dir}/package.json`);
    write(`${dir}/pkg/package.json`);
    write(`backend/${dir}/package.json`);
    write("backend/package.json");
    expect(findApps(project)).toEqual(["backend"]);
  });

  it("keeps folders whose name only contains a skipped word", () => {
    write("docs-site/package.json");
    write("contest/package.json");
    expect(findApps(project)).toEqual(["contest", "docs-site"]);
  });

  it("returns an app whose package.json is not valid JSON", () => {
    write("backend/package.json", "{ broken");
    expect(findApps(project)).toEqual(["backend"]);
  });

  it("ignores a folder named package.json", () => {
    write("backend/package.json/readme.txt", "x");
    expect(findApps(project)).toEqual([]);
  });

  describe.skipIf(!canSymlink)("with links", () => {
    it("does not follow a linked folder", () => {
      write("backend/package.json");
      fs.symlinkSync(path.join(project, "backend"), path.join(project, "alias"), "dir");
      expect(findApps(project)).toEqual(["backend"]);
    });

    it("counts a nested package.json linked inside the project, not one linked outside or broken", () => {
      write("shared/manifest.json");
      write("inner/index.ts", "");
      write("outer/index.ts", "");
      write("broken/index.ts", "");
      fs.writeFileSync(path.join(base, "outside.json"), "{}");
      fs.symlinkSync(path.join(project, "shared", "manifest.json"), path.join(project, "inner", "package.json"), "file");
      fs.symlinkSync(path.join(base, "outside.json"), path.join(project, "outer", "package.json"), "file");
      fs.symlinkSync(path.join(base, "gone.json"), path.join(project, "broken", "package.json"), "file");
      expect(findApps(project)).toEqual(["inner"]);
    });

    it("counts a root package.json that is a link outside the project", () => {
      fs.writeFileSync(path.join(base, "outside.json"), "{}");
      fs.symlinkSync(path.join(base, "outside.json"), path.join(project, "package.json"), "file");
      expect(findApps(project)).toEqual(["."]);
    });

    it("searches a project whose root folder is itself a link", () => {
      write("backend/package.json");
      const linked = path.join(base, "linked-root");
      fs.symlinkSync(project, linked, "dir");
      expect(findApps(linked)).toEqual(["backend"]);
    });
  });
});
