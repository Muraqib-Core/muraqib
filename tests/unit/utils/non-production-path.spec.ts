import { describe, expect, test } from "vitest";
import { isNonProductionPath } from "../../../src/utils/non-production-path.js";

describe("isNonProductionPath", () => {
  test.each([
    "src/a.test.ts",
    "src/a.spec.js",
    "src/a.test.tsx",
    "src/utils/jwt/jwt.test.ts",
    "test/a.ts",
    "tests/a.ts",
    "packages/zod/src/tests/a.ts",
    "src/__tests__/a.ts",
    "src/__mocks__/fs.ts",
    "bench/a.ts",
    "packages/bench/a.ts",
    "benchmark/a.ts",
    "benchmarks/a.ts",
    "fixture/a.ts",
    "fixtures/a.ts",
    "example/a.ts",
    "examples/a.ts",
    "doc/a.ts",
    "docs/a.ts",
    "src\\tests\\a.ts",
    "C:\\proj\\test\\a.ts",
  ])("%s is non-production", (file) => {
    expect(isNonProductionPath(file)).toBe(true);
  });

  test.each([
    "src/a.ts",
    "src/index.ts",
    "src/latest/a.ts",
    "src/contest.ts",
    "src/testing-utils.ts",
    "src/benchmarking.ts",
    "src/protest/a.ts",
    "lib/documents/a.ts",
    "a.test",
    "test.ts",
    "",
  ])("%s is production", (file) => {
    expect(isNonProductionPath(file)).toBe(false);
  });
});
