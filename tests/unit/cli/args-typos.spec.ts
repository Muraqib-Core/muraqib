import { describe, expect, test } from "vitest";
import { parseArgs } from "../../../src/cli/args.js";

describe("a mistyped value is refused instead of ignored", () => {
  test.each([["--modules", "secrte"], ["-m", "nothing"], ["--skip-modules", "asnyc"], ["--format", "xml"], ["-f", "pdf"]])(
    "%s %s",
    (flag, value) => {
      expect(() => parseArgs([flag, value])).toThrow(/Unknown/);
    }
  );

  test("a part of a module name and a known format are accepted", () => {
    expect(parseArgs(["--modules", "secret,docker", "--format", "json"])).toMatchObject({ modules: ["secret", "docker"], format: "json" });
  });
});
