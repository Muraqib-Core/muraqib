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
    expect(locked("node-fetch", "^3.2.8")).toBe("3.3.2");
    expect(locked("@scope/ui", "^1.0.0")).toBe("1.4.0");
    expect(locked("lodash", "^4.0.0")).toBeUndefined();
  });

  it("reads a pnpm v5 lock file", () => {
    write("pnpm-lock.yaml", "lockfileVersion: 5.4\ndependencies:\n  react-dom: 18.2.0_react@18.2.0\n");
    expect(readLockedVersions(dir)("react-dom", "^18.0.0")).toBe("18.2.0");
  });

  it("reads package-lock.json of both layouts", () => {
    write("package-lock.json", JSON.stringify({ packages: { "node_modules/a": { version: "1.2.3" } } }));
    write("npm-shrinkwrap.json", JSON.stringify({ dependencies: { b: { version: "2.0.0" } } }));
    const locked = readLockedVersions(dir);
    expect(locked("a", "^1.0.0")).toBe("1.2.3");
    expect(locked("b", "^2.0.0")).toBe("2.0.0");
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
    expect(locked("@scope/a", "^1.1.0")).toBe("1.5.0");
    expect(locked("b", "^2.0.0")).toBe("2.3.4");
    expect(locked("b", "^9.0.0")).toBeUndefined();
  });

  it("answers nothing for missing or unreadable lock files", () => {
    write("pnpm-lock.yaml", "a: [unclosed");
    write("package-lock.json", "{ nope");
    expect(readLockedVersions(dir)("a", "^1.0.0")).toBeUndefined();
  });
});
