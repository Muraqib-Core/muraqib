import { describe, expect, it } from "vitest";
import { parseArgs } from "../../../src/cli/args.js";

describe("--skip-modules", () => {
  it("is a comma-separated list and independent of --modules", () => {
    const options = parseArgs(["audit", "--modules", "memory", "--skip-modules", "secret-guard,env-docs-guard"]);
    expect(options.modules).toEqual(["memory"]);
    expect(options.skipModules).toEqual(["secret-guard", "env-docs-guard"]);
  });

  it("is unset by default", () => {
    expect(parseArgs(["audit"]).skipModules).toBeUndefined();
  });
});
