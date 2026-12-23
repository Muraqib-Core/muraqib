import { describe, expect, it } from "vitest";
import { findSecrets } from "../../../src/core/secret-detector.js";
import { isKeyMaterialName, looksLikeNamedKeyValue } from "../../../src/core/secret-named-keys.js";
import { isVariableReference } from "../../../src/core/secret-values.js";

const scan = (text: string, file = "config/env/all.js"): string[] =>
  findSecrets(text, { file, includeHeuristics: false, ignorePlaceholders: true }).map((match) => match.type);

/** Invented, built at run time so no file holds a key-shaped literal. */
const generated = ["q7rm2kd9", "xw4hz8pn", "3vbt6ys1", "lc"].join("");

describe("values of names that only hold a key", () => {
  it.each([
    'cryptoKey: "a_secure_key_for_crypto_here",',
    'cookieSecret: "session_cookie_secret_key_here",',
    `zapApiKey: "${generated}",`,
    `const encryption_key = "${generated}";`,
  ])("reports %s as a warning", (line) => {
    const matches = findSecrets(line, { file: "config/env/all.js", ignorePlaceholders: true, includeHeuristics: false });
    expect(matches.map((match) => [match.type, match.blocking])).toEqual([["api_key", false]]);
  });

  it.each([
    'apiKey: "x-api-key"',
    'apiKey: "REACT_APP_SERVICE_API_KEY"',
    'apiKey: "your-api-key-goes-here"',
    'apiKey: "user-api-key-storage-slot"',
    'apiKey: "settings.integrations.api.key.label"',
    'secretKey: "Enter the secret key of your account"',
    'cryptoKey: "${CRYPTO_KEY_FROM_THE_VAULT}"',
    "cryptoKey: process.env.CRYPTO_KEY,",
    `apiKeyId: "${generated}"`,
    `sortKey: "${generated}"`,
  ])("stays silent for %s", (line) => {
    expect(scan(line)).toEqual([]);
  });

  it("judges names and values", () => {
    expect(isKeyMaterialName("zapApiKey")).toBe(true);
    expect(isKeyMaterialName("apikey")).toBe(true);
    expect(isKeyMaterialName("primaryKey")).toBe(false);
    expect(looksLikeNamedKeyValue("aaaaaaaaaaaaaaa1")).toBe(false);
  });
});

describe("variable placeholders", () => {
  it("is silent for SQL shown in documentation", () => {
    const html = "<pre>SELECT * FROM accounts WHERE username = '$username' AND password = '$password'</pre>";
    expect(scan(html, "app/views/tutorial/a1.html")).toEqual([]);
  });

  it.each(["$password", "$userPassword", "$DB_PASS", "${pwd}", "{{ password }}", "{password}", ":password", "%s", "%PASSWORD%"])(
    "treats %s as a variable",
    (value) => {
      expect(isVariableReference(value)).toBe(true);
      expect(scan(`password = '${value}'`)).toEqual([]);
    }
  );

  it.each(["$ummer2019x", "$Tr0ub4dor", "p@$$word-9182"])("still reports %s", (value) => {
    expect(scan(`password = '${value}'`)).toEqual(["password"]);
  });
});
