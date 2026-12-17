import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const root = join(import.meta.dirname, "..", "..", "..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

describe("privacy documentation matches the payload", () => {
  const limitations = read("docs/limitations.md");
  const section = limitations.slice(limitations.indexOf("## What is sent to Gemini"), limitations.indexOf("## Platforms"));
  const advisor = read("src/ai/advisor.ts");
  const fallback = read("src/ai/fallback.ts");

  test("the section exists and lists each flag", () => {
    expect(section.length).toBeGreaterThan(200);
    expect(section).toContain("`--ai-advisory`, request 1");
    expect(section).toContain("`--ai-advisory`, request 2");
    expect(section).toContain("`muraqib-agent --explain`");
  });

  test("README no longer implies one gate for both flags and points at the section", () => {
    const readme = read("README.md");
    expect(readme).not.toContain("a call is aborted if a secret survives redaction (`tests/unit/agent-v2");
    expect(readme).toContain("docs/limitations.md#what-is-sent-to-gemini");
  });

  test("the documented gate, notice and key aliases exist in the code", () => {
    expect(advisor).toContain("payloadContainsSecret(contents)");
    expect(fallback).toContain("payloadContainsSecret(prompt)");
    expect(advisor).toContain("GOOGLE_API_KEY");
    expect(section).toContain("GOOGLE_API_KEY");
  });

  test("what the docs say is not sent is not in the payload builder", () => {
    expect(section).toContain("The value and its length");
    expect(fallback).not.toMatch(/runtimeEnv\[key\][^)]*\.length/);
    expect(advisor).not.toMatch(/\.location|\.evidence/);
  });
});
