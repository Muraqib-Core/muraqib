import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_EXTENSIONS, extensionOf, extensionsToScan, ruleAppliesTo } from "../../../src/utils/rule-extensions.js";

describe("extensionOf", () => {
  it.each([
    ["src/a.ts", "ts"],
    ["src/App.TSX", "tsx"],
    ["src/a.test.mts", "mts"],
    ["src/.hidden", ""],
    ["Makefile", ""],
    ["src.v2/readme", ""],
  ])("%s -> %s", (file, expected) => expect(extensionOf(file)).toBe(expected));

  it.each([
    ["src\\app\\Button.tsx", "tsx"],
    ["C:\\proj\\build\\out.mts", "mts"],
    ["public\\mockServiceWorker.js", "js"],
    [".\\src\\a.ts", "ts"],
  ])("backslash path %s -> %s", (file, expected) => expect(extensionOf(file)).toBe(expected));
});

describe("ruleAppliesTo", () => {
  it("runs on .ts only when a rule lists no extensions", () => {
    expect(DEFAULT_RULE_EXTENSIONS).toEqual(["ts"]);
    expect(ruleAppliesTo(undefined, "src/a.ts")).toBe(true);
    expect(ruleAppliesTo(undefined, "src/a.tsx")).toBe(false);
    expect(ruleAppliesTo(undefined, "src/a.js")).toBe(false);
  });

  it("honours an explicit allow-list", () => {
    expect(ruleAppliesTo(["ts", "tsx"], "src/a.tsx")).toBe(true);
    expect(ruleAppliesTo(["ts", "tsx"], "src/a.mts")).toBe(false);
    expect(ruleAppliesTo([], "src/a.ts")).toBe(false);
  });

  it("gives the same answer for Windows and POSIX paths", () => {
    for (const [posix, win] of [
      ["src/app/Button.tsx", "src\\app\\Button.tsx"],
      ["src/a.ts", "C:\\proj\\src\\a.ts"],
      ["lib/x.mts", "lib\\x.mts"],
    ] as const) {
      expect(ruleAppliesTo(["ts", "tsx"], win)).toBe(ruleAppliesTo(["ts", "tsx"], posix));
      expect(ruleAppliesTo(undefined, win)).toBe(ruleAppliesTo(undefined, posix));
    }
  });
});

describe("extensionsToScan", () => {
  it("always contains ts and has no repeats", () => {
    expect(extensionsToScan([])).toEqual(["ts"]);
    expect(extensionsToScan([undefined, undefined])).toEqual(["ts"]);
    expect(extensionsToScan([["tsx", "ts"], undefined, ["tsx", "mts"]])).toEqual(["ts", "tsx", "mts"]);
  });
});
