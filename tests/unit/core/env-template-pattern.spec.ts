import { describe, expect, test } from "vitest";
import { ENV_TEMPLATE_PATTERN } from "../../../src/core/helpers/env-parser.js";

describe("ENV_TEMPLATE_PATTERN", () => {
  test.each([".env.example", ".env.sample", ".env.template", ".env.dist", ".env.defaults", ".env.example-e2e", ".env.example_local"])(
    "%s is a template",
    (name) => {
      expect(ENV_TEMPLATE_PATTERN.test(name)).toBe(true);
    }
  );

  test.each([".env", ".env.local", ".env.production", ".env.examples"])("%s is not a template", (name) => {
    expect(ENV_TEMPLATE_PATTERN.test(name)).toBe(false);
  });

  test("a long run of repeated suffixes is rejected in linear time (no polynomial backtracking)", () => {
    const hostile = ".dist-".repeat(20_000) + "!";
    const started = performance.now();
    expect(ENV_TEMPLATE_PATTERN.test(hostile)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
