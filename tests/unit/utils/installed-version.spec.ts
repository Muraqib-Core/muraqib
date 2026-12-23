import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLockedVersions } from "../../../src/utils/installed-version.js";

describe("readLockedVersions", () => {
  let dir = "";
  const write = (name: string, content: string): void => fs.writeFileSync(path.join(dir, name), content);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-locked-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reads the root importer of a pnpm lock file, without the peer suffix", () => {
    write(
      "pnpm-lock.yaml",
      [
        "lockfileVersion: '9.0'",
        "importers:",
        "  .:",
        "    dependencies:",
        "      node-fetch:",
        "        specifier: ^3.2.8",
        "        version: 3.3.2",
        "    devDependencies:",
        "      '@scope/ui':",
        "        specifier: ^1.0.0",
        "        version: 1.4.0(react@18.2.0)",
        "  packages/other:",
        "    dependencies:",
        "      lodash:",
        "        specifier: ^4.0.0",
        "        version: 4.0.0",
      ].join("\n")
    );
    const locked = readLockedVersions(dir);
    expect(locked("node-fetch", "^3.2.8")).toEqual({ name: "node-fetch", version: "3.3.2" });
    expect(locked("@scope/ui", "^1.0.0")?.version).toBe("1.4.0");
    expect(locked("lodash", "^4.0.0")).toBeUndefined();
  });

  it("reads a pnpm v5 lock file", () => {
    write("pnpm-lock.yaml", "lockfileVersion: 5.4\ndependencies:\n  react-dom: 18.2.0_react@18.2.0\n");
    expect(readLockedVersions(dir)("react-dom", "^18.0.0")?.version).toBe("18.2.0");
  });

  it("reads package-lock.json of both layouts", () => {
    write("package-lock.json", JSON.stringify({ packages: { "node_modules/a": { version: "1.2.3" } } }));
    write("npm-shrinkwrap.json", JSON.stringify({ dependencies: { b: { version: "2.0.0" } } }));
    const locked = readLockedVersions(dir);
    expect(locked("a", "^1.0.0")?.version).toBe("1.2.3");
    expect(locked("b", "^2.0.0")?.version).toBe("2.0.0");
  });

  it("reads classic and berry yarn entries by their declared range", () => {
    write(
      "yarn.lock",
      [
        "# yarn lockfile v1",
        '"@scope/a@^1.0.0", "@scope/a@^1.1.0":',
        '  version "1.5.0"',
        "",
        '"b@npm:^2.0.0":',
        "  version: 2.3.4",
      ].join("\n")
    );
    const locked = readLockedVersions(dir);
    expect(locked("@scope/a", "^1.1.0")?.version).toBe("1.5.0");
    expect(locked("b", "^2.0.0")?.version).toBe("2.3.4");
    expect(locked("b", "^9.0.0")).toBeUndefined();
  });

  it("answers nothing for missing or unreadable lock files", () => {
    write("pnpm-lock.yaml", "a: [unclosed");
    write("package-lock.json", "{ nope");
    expect(readLockedVersions(dir)("a", "^1.0.0")).toBeUndefined();
  });
});

/** Lock files written by npm 6, 8 and 10, yarn 1 and 4, and pnpm 7, 8, 9 and 11. */
describe("readLockedVersions on real lock files", () => {
  let root = "";
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const project = (files: Record<string, string>): string => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-locked-"));
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), content);
    }
    return root;
  };
  const fixture = (file: string): string => fs.readFileSync(new URL(`../../fixtures/locks/${file}`, import.meta.url), "utf8");
  const shown = (directory: string, declared: Record<string, string>): Record<string, string> => {
    const locked = readLockedVersions(directory);
    return Object.fromEntries(
      Object.entries(declared).flatMap(([dependency, spec]) => {
        const found = locked(dependency, spec);
        return found === undefined ? [] : [[dependency, `${found.name}@${found.version}`]];
      })
    );
  };
  const DECLARED = { lodash: "^4.17.0", "my-lodash": "npm:lodash@4.17.20", "@types/ms": "^0.7.0", absent: "^1.0.0" };

  it.each([
    ["npm-v1", "package-lock.json"],
    ["npm-v2", "package-lock.json"],
    ["npm-v3", "package-lock.json"],
    ["yarn-classic", "yarn.lock"],
    ["yarn-berry", "yarn.lock"],
  ])("%s: resolves ranges and the real name behind an alias", (name, file) => {
    project({ [file]: fixture(`${name}/${file}`) });
    expect(shown(root, DECLARED)).toEqual({ lodash: "lodash@4.18.1", "my-lodash": "lodash@4.17.20", "@types/ms": "@types/ms@0.7.34" });
  });

  it.each(["v5-workspace", "v6-workspace", "v9-workspace"])("pnpm %s: resolves aliases and peer suffixes", (name) => {
    project({ "pnpm-lock.yaml": fixture(`pnpm-${name}/pnpm-lock.yaml`) });
    expect(shown(root, { "my-lodash": "npm:lodash@4.17.20", "my-types": "npm:@types/ms@0.7.34", "react-dom": "18.2.0" })).toEqual({
      "my-lodash": "lodash@4.17.20",
      "my-types": "@types/ms@0.7.34",
      "react-dom": "react-dom@18.2.0",
    });
  });

  it.each(["v5-single", "v6-single"])("pnpm %s: reads the top-level sections", (name) => {
    project({ "pnpm-lock.yaml": fixture(`pnpm-${name}/pnpm-lock.yaml`) });
    expect(shown(root, { "my-lodash": "npm:lodash@4.17.20", ms: "^2.1.0" })).toEqual({ "my-lodash": "lodash@4.17.20", ms: "ms@2.1.3" });
  });

  it("reads the project document of a multi-document pnpm lock file", () => {
    project({ "pnpm-lock.yaml": fixture("pnpm-v9-multi-document/pnpm-lock.yaml") });
    expect(shown(root, { ms: "2.1.3", pnpm: "11.x" })).toEqual({ ms: "ms@2.1.3" });
  });

  it.each([
    ["pnpm-lock.yaml", "pnpm-v9-workspace/pnpm-lock.yaml"],
    ["package-lock.json", "npm-v3/package-lock.json"],
    ["yarn.lock", "yarn-berry/yarn.lock"],
  ])("finds %s of the workspace root for a member", (file, source) => {
    project({ [file]: fixture(source) });
    expect(shown(path.join(root, "packages/a"), { lodash: "4.17.19" })).toEqual({ lodash: "lodash@4.17.19" });
  });

  it("does not leave the repository, or use a root lock file that does not list the directory", () => {
    project({ "package-lock.json": fixture("npm-v3/package-lock.json"), "packages/a/.git/HEAD": "" });
    expect(shown(path.join(root, "packages/a"), { lodash: "4.17.19" })).toEqual({});
    expect(shown(path.join(root, "elsewhere"), { lodash: "^4.17.0" })).toEqual({});
  });

  it("prefers the lock file of the declared package manager", () => {
    project({
      "package.json": '{"packageManager":"npm@10.0.0"}',
      "package-lock.json": fixture("npm-v3/package-lock.json"),
      "pnpm-lock.yaml": fixture("pnpm-v9-workspace/pnpm-lock.yaml"),
    });
    expect(shown(root, { lodash: "^4.17.0" })).toEqual({ lodash: "lodash@4.18.1" });
  });
});
