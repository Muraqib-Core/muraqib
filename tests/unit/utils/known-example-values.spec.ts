import { describe, expect, test } from "vitest";
import { isDocumentationOrTemplatePath, isFakeTestValue, isKnownExampleValue, isPlaceholderToken, KNOWN_EXAMPLE_VALUES } from "../../../src/utils/known-example-values.js";

describe("known example values registry", () => {
  test.each([
    "AKIAIOSFODNN7EXAMPLE",
    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    "AKIAI44QH8DHBEXAMPLE",
    "sk_test_" + "4eC39HqLyjWDarjtT1zdp7dc",
    "pk_test_" + "TYooMQauvdEDq54NiTphI7jx",
  ])("%s is a documented example", (value) => {
    expect(KNOWN_EXAMPLE_VALUES.has(value)).toBe(true);
    expect(isKnownExampleValue(value)).toBe(true);
  });

  test.each([
    "sk_live_" + "xxxxxxxxxxxxxxxxxxxxxxxx",
    "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "sk-your-key-here-1234567890abcdef",
    "sk-replace_me_with_real_key_1234",
    "AKIAXXXXXXXXXXXXXXXX",
    "xoxb-00000000000000",
    "AKIAZZZZZZZZZZZZEXAMPLE",
  ])("%s is a placeholder token", (value) => {
    expect(isPlaceholderToken(value)).toBe(true);
  });

  test.each([
    "AKIAQ3Z7XK2M9PLR4TVB",
    "AKIAIOSFODNN7ABCDEFG",
    "sk_live_" + "51HxQ2cLkd9Zr7TnPwB3yA8mE",
    "ghp_Zq8L2mVx9TrBn4KdYw7PcJf3Hs6Ua1EgXoNi",
    "sk-proj-aB3dE5gH7jK9mN2pQ4rS6tU8vW0xYz",
    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYREALKEY12",
    ["ASIA", "ABCDEFGHIJKLMNOP"].join(""),
    "AKIA1234567890123456",
  ])("%s is not hidden: a real-format key that is not a known example", (value) => {
    expect(isKnownExampleValue(value)).toBe(false);
  });

  test("a known example is matched exactly, not by prefix", () => {
    expect(isKnownExampleValue("AKIAIOSFODNN7EXAMPLE")).toBe(true);
    expect(KNOWN_EXAMPLE_VALUES.has("AKIAIOSFODNN7EXAMPLE2")).toBe(false);
    expect(KNOWN_EXAMPLE_VALUES.has("sk_test_" + "4eC39HqLyjWDarjtT1zdp7dd")).toBe(false);
  });

  test("short repetitions are not judged", () => {
    expect(isPlaceholderToken("sk_xy")).toBe(false);
    expect(isPlaceholderToken("ghp_1111")).toBe(false);
  });

  test.each(["README.md", "docs/guide.mdx", "docs\\setup.rst", ".env.example", "apps/web/.env.production.sample", "notes.txt"])("%s is documentation or a template", (file) => {
    expect(isDocumentationOrTemplatePath(file)).toBe(true);
  });

  test.each(["src/readme.ts", ".env", ".env.local", "src/config.ts", "docs/index.ts"])("%s is not", (file) => {
    expect(isDocumentationOrTemplatePath(file)).toBe(false);
  });
});

const CYCLE = "1234567890abcdef".repeat(2);

describe("self-declared fake values (test files only)", () => {
  test.each([
    `sk-test-${CYCLE}`,
    `sk-fake-${"abc123".repeat(5)}`,
    `sk-proj-dummy-${CYCLE}`,
    `sk-ant-mock_${CYCLE}`,
    `sk-test-key-${CYCLE}1234`,
    `fake_api_key_${CYCLE}`,
  ])("%s is made up", (value) => {
    expect(isFakeTestValue(value)).toBe(true);
  });

  test("the test-only rule does not widen what is dropped outside tests", () => {
    expect(isKnownExampleValue(`sk-test-${CYCLE}`)).toBe(false);
    expect(isKnownExampleValue(`sk-ant-mock_${CYCLE}`)).toBe(false);
  });

  test.each([
    "sk-test-" + "aB3dE5gH7jK9mN2pQ4rS6tU8vW0xYz",
    "sk-test-" + "1234567890abcdef",
    "sk-test-" + "abcdefghijklmnopqrstuvwxyz012345",
    "sk-test-" + "1234567890abcdefg".repeat(2),
    `sk-test-${CYCLE}Q`,
    `sk-test-Zq8L2mVx9-${CYCLE}`,
    `sk-${CYCLE}`,
    `sk-testing-${CYCLE}`,
    `sk-test${CYCLE}`,
    `sk_test_${CYCLE}`,
    `sk_live_${CYCLE}`,
    `sk_live_test_${CYCLE}`,
    `ghp_${CYCLE}abcd`,
  ])("%s is not", (value) => {
    expect(isFakeTestValue(value)).toBe(false);
  });
});
