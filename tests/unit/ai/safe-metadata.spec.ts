import { describe, expect, test } from "vitest";
import {
  extractSafeMetadata,
  isPlainVersionRange,
  payloadContainsSecret,
  redactDependencySpecs,
  redactSecretsInText,
} from "../../../src/ai/safe-metadata.js";

const elapsed = (fn: () => unknown): number => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

describe("redactSecretsInText: patterns added for the AI payload", () => {
  const cases: ReadonlyArray<{ name: string; secret: string; text: (s: string) => string; harmless: string }> = [
    {
      name: "token-only URL user-info",
      secret: "TOKENONLY1234567890",
      text: (s) => `git+https://${s}@example.com/x.git`,
      harmless: "git+ssh://git@github.com/acme/p.git and https://example.com/a@b",
    },
    {
      name: "Slack token",
      secret: "xoxb-1234567890-abcdefghij",
      text: (s) => `slack ${s} here`,
      harmless: "the xox prefix alone and xoxb- are fine",
    },
    {
      name: "npm token",
      secret: "npm_abcdefghijklmnopqrstuvwxyz0123456789",
      text: (s) => `//registry/:_authToken=${s}`,
      harmless: "run npm_config_cache or npm install lodash",
    },
    {
      name: "GitLab token",
      secret: "glpat-abcdefghijklmnopqrst",
      text: (s) => `header ${s}`,
      harmless: "glpat- is the prefix and glpat-short stays",
    },
  ];

  for (const c of cases) {
    test(`${c.name}: removed`, () => {
      const out = redactSecretsInText(c.text(c.secret));
      expect(out).not.toContain(c.secret);
      expect(out).toContain("[REDACTED]");
    });

    test(`${c.name}: ordinary text is not altered`, () => {
      expect(redactSecretsInText(c.harmless)).toBe(c.harmless);
    });
  }

  test("keeps the scheme and host of a token-only URL so the finding stays readable", () => {
    expect(redactSecretsInText("https://TOKENONLY1234567890@host/x.git")).toBe("https://[REDACTED]@host/x.git");
  });

  test("the new patterns are linear on adversarial input", () => {
    const big = 100_000;
    expect(elapsed(() => redactSecretsInText(`://${"a".repeat(big)}`))).toBeLessThan(1000);
    expect(elapsed(() => redactSecretsInText(`xoxb-${"-".repeat(big)}`))).toBeLessThan(1000);
    expect(elapsed(() => redactSecretsInText(`npm_${"a".repeat(big)}`))).toBeLessThan(1000);
    expect(elapsed(() => redactSecretsInText(`glpat-${"_".repeat(big)}`))).toBeLessThan(1000);
  });
});

describe("redactSecretsInText: credentialed URL", () => {
  test("removes user:password from a URL and keeps the host", () => {
    expect(redactSecretsInText("git+https://user:tok3n@example.com/x.git")).toBe("[REDACTED]example.com/x.git");
  });

  test("a URL without credentials is not altered", () => {
    expect(redactSecretsInText("https://example.com/path?a=1")).toBe("https://example.com/path?a=1");
  });

  test("is linear on a long letter run with no scheme separator", () => {
    expect(elapsed(() => redactSecretsInText(`${"a".repeat(100_000)}://x`))).toBeLessThan(1000);
    expect(elapsed(() => redactSecretsInText(`://${"a".repeat(100_000)}`))).toBeLessThan(1000);
  });
});

describe("isPlainVersionRange", () => {
  test.each(["1.2.3", "^1.2.3", "~1.2", ">=1 <2", "1.x", "*", "2.0.0-beta.1", "1.2.3 - 2.3.4", "^1 || ^2", "v1.0.0"])(
    "accepts %s",
    (spec) => expect(isPlainVersionRange(spec)).toBe(true)
  );

  test.each([
    "git+https://user:tok3n@example.com/x.git",
    "https://deploy:pw@registry.corp.example/a-1.0.0.tgz",
    "github:acme/private#ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "file:../local",
    "npm:other@^1",
    "latest",
    "",
    "^1.2.3 && echo hi",
  ])("rejects %s", (spec) => expect(isPlainVersionRange(spec)).toBe(false));
});

describe("redactDependencySpecs", () => {
  test("keeps names and plain ranges, replaces everything else", () => {
    expect(
      redactDependencySpecs({
        express: "^4.18.0",
        lodash: "4.17.20",
        privlib: "git+https://user:tok3nSECRET99@example.com/x.git",
        typo: "github:acme/private#ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      })
    ).toEqual({
      express: "^4.18.0",
      lodash: "4.17.20",
      privlib: "[redacted]",
      typo: "[redacted]",
    });
  });

  test("an empty map stays empty", () => {
    expect(redactDependencySpecs({})).toEqual({});
  });
});

describe("payloadContainsSecret", () => {
  test("flags a real-looking credential", () => {
    expect(payloadContainsSecret("AKIAIOSFODNN7EXAMPLE")).toBe(true);
  });

  test("passes ordinary advisory text", () => {
    expect(payloadContainsSecret("[osv] Dependency Problem: lodash: Package 'lodash' (4.17.20) has 4 known vulnerabilities.")).toBe(false);
  });
});

describe("extractSafeMetadata", () => {
  test("never exposes the value or its length", () => {
    const meta = extractSafeMetadata("STRIPE_KEY", "sk-demo1234567890abcdefghijklmnop");
    expect(meta).toEqual({ name: "STRIPE_KEY", classification: "credential-secret", hasCredentials: true, formatValid: true });
    expect(Object.keys(meta)).not.toContain("length");
  });
});
