import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAVICON_LINK } from "../../../src/shared/logo.js";

describe("FAVICON_LINK", () => {
  it("inlines the same mark as docs/assets/logo.svg", () => {
    const file = readFileSync(new URL("../../../docs/assets/logo.svg", import.meta.url), "utf8");
    const inlined = decodeURIComponent(FAVICON_LINK.split("data:image/svg+xml,")[1]?.split('"')[0] ?? "");
    const marks = (svg: string): string => svg.slice(svg.indexOf("<rect")).trim();

    expect(marks(inlined)).toBe(marks(file));
  });
});
