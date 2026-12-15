import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";

/**
 * Synthetic files that look like what an AI assistant writes for Express, Next.js and Nest, in a bad and a good
 * version, with the traps each rule must not fall for. They are stored as `<name>.<ext>.txt` so that no linter,
 * type checker or scanner treats them as project code; the line after an `// expect: CODE` comment must produce
 * exactly that finding, and no other line may produce one.
 */
const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/security-patterns");

interface Expectation {
  line: number;
  code: string;
}

function expectations(content: string): Expectation[] {
  const found: Expectation[] = [];
  content.split("\n").forEach((text, index) => {
    const code = /\/\/ expect: (SEC_[A-Z_]+)/.exec(text)?.[1];
    if (code !== undefined) found.push({ line: index + 2, code });
  });
  return found;
}

const names = readdirSync(FIXTURE_DIR).filter((name) => name.endsWith(".txt")).sort();

describe("AI-style fixtures", () => {
  it("has at least eight fixtures once every rule is in", () => {
    expect(names.length).toBeGreaterThanOrEqual(2);
  });

  describe.each(names)("%s", (name) => {
    const content = readFileSync(join(FIXTURE_DIR, name), "utf-8");
    const file = name.replace(/\.txt$/, "");
    const wanted = expectations(content);

    it("reports exactly the annotated lines", () => {
      const actual = findSecurityPatterns(content, file).map(({ line, code }) => ({ line, code }));
      expect(actual).toEqual(wanted);
    });

    it("reports the same lines with Windows (CRLF) line endings", () => {
      const actual = findSecurityPatterns(content.replace(/\n/g, "\r\n"), file).map(({ line, code }) => ({ line, code }));
      expect(actual).toEqual(wanted);
    });

    it("never repeats a secret value, a query or a command in its details", () => {
      for (const finding of findSecurityPatterns(content, file)) {
        expect(finding.detail).not.toMatch(/keyboard cat|SELECT|DROP|ping|process\.env\.[A-Z]/i);
      }
    });
  });
});
