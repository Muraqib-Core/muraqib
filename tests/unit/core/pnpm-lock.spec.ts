import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { readPnpmPackages } from "../../../src/core/helpers/pnpm-lock.js";

/** Lock files written by pnpm 7, 8, 9 and 11. */
const fixture = (name: string): string =>
  fs.readFileSync(new URL(`../../fixtures/locks/pnpm-${name}/pnpm-lock.yaml`, import.meta.url), "utf8");

const versionsOf = (content: string): Record<string, string[]> => {
  const found: Record<string, string[]> = {};
  for (const { name, version } of readPnpmPackages(content)) (found[name] ??= []).push(version);
  return found;
};

describe("readPnpmPackages", () => {
  it.each(["v5-workspace", "v6-workspace", "v9-workspace"])("%s: names URL tarballs and leaves out local directories", (name) => {
    const found = versionsOf(fixture(name));
    expect(found["ms"]).toEqual(["2.1.3"]);
    expect(found["lodash"]).toEqual(["4.17.19", "4.17.20"]);
    expect(found["react-dom"]).toEqual(["17.0.2", "18.2.0"]);
    expect(found["@types/ms"]).toEqual(["0.7.34"]);
    expect(Object.keys(found).filter((n) => n.includes("/") && !n.startsWith("@types/"))).toEqual([]);
    expect(found["local-pkg"]).toBeUndefined();
  });

  it("skips the pnpm 11 document that locks pnpm itself and reads git entries", () => {
    expect(versionsOf(fixture("v9-multi-document"))).toEqual({
      "is-number": ["6.0.0"],
      "is-odd": ["3.0.1"],
      ms: ["2.1.3"],
    });
  });

  it("takes name and version from the entry fields for v5 git and custom registry keys", () => {
    const lock = [
      "lockfileVersion: 5.4",
      "packages:",
      "  github.com/o/repo/0a1b2c:",
      "    name: repo",
      "    version: 1.2.0",
      "  registry.example.com/@s/p/2.0.0:",
      "    name: '@s/p'",
      "    version: 2.0.0",
      "  github.com/o/unnamed/0a1b2c:",
      "    dev: false",
    ].join("\n");
    expect(versionsOf(lock)).toEqual({ repo: ["1.2.0"], "@s/p": ["2.0.0"] });
  });

  it("returns nothing for unparsable content", () => {
    expect(readPnpmPackages("packages:\n  a: [")).toEqual([]);
    expect(readPnpmPackages("")).toEqual([]);
  });
});
