import { describe, expect, it } from "vitest";
import { stripBom } from "../../../src/shared/json-text.js";

describe("stripBom", () => {
  it("removes one leading byte order mark so JSON.parse accepts the file", () => {
    expect(() => JSON.parse("\uFEFF{\"a\":1}")).toThrow();
    expect(JSON.parse(stripBom("\uFEFF{\"a\":1}"))).toEqual({ a: 1 });
  });

  it("leaves text without a mark, and an empty string, alone", () => {
    expect(stripBom("{\"a\":1}")).toBe("{\"a\":1}");
    expect(stripBom("")).toBe("");
  });
});
