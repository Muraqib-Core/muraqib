import { describe, expect, it } from "vitest";
import { shouldUseColor } from "../../../src/shared/constants.js";

describe("shouldUseColor", () => {
  it("is on for a terminal and off for a pipe or file", () => {
    expect(shouldUseColor({}, true)).toBe(true);
    expect(shouldUseColor({}, false)).toBe(false);
  });

  it("NO_COLOR wins over everything, an empty NO_COLOR does not", () => {
    expect(shouldUseColor({ NO_COLOR: "1", FORCE_COLOR: "1" }, true)).toBe(false);
    expect(shouldUseColor({ NO_COLOR: "" }, true)).toBe(true);
  });

  it("FORCE_COLOR turns colour on for a pipe unless it says 0 or false", () => {
    expect(shouldUseColor({ FORCE_COLOR: "1" }, false)).toBe(true);
    expect(shouldUseColor({ FORCE_COLOR: "0" }, true)).toBe(false);
    expect(shouldUseColor({ FORCE_COLOR: "false" }, true)).toBe(false);
  });
});
