import { describe, expect, test } from "vitest";
import { isDocumentationOrTemplatePath, isKnownExampleValue, isPlaceholderToken, KNOWN_EXAMPLE_VALUES } from "../../../src/utils/known-example-values.js";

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
    "ASIAABCDEFGHIJKLMNOP",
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
