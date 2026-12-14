import { describe, expect, it } from "vitest";
import { isPublicEnvSecretName, looksLikeSetSecretValue, publicEnvPrefix, publicEnvSecretReads, publicEnvSecretsInEnvFile } from "../../../src/core/public-env-secret.js";

describe("isPublicEnvSecretName", () => {
  it.each([
    "NEXT_PUBLIC_STRIPE_SECRET_KEY",
    "NEXT_PUBLIC_API_SECRET",
    "NEXT_PUBLIC_API_KEY",
    "NEXT_PUBLIC_OPENAI_API_KEY",
    "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_AUTH_TOKEN",
    "VITE_ADMIN_PASSWORD",
    "VITE_PRIVATE_KEY",
    "VITE_GITHUB_TOKEN",
    "REACT_APP_JWT_SECRET",
    "REACT_APP_DB_PASSWORD",
    "EXPO_PUBLIC_API_TOKEN",
    "GATSBY_MAILGUN_API_KEY",
    "PUBLIC_GITHUB_TOKEN",
    "NEXT_PUBLIC_RECAPTCHA_SECRET",
    "NEXT_PUBLIC_CLIENT_SECRET",
  ])("%s is a secret exposed to the browser", (name) => {
    expect(isPublicEnvSecretName(name)).toBe(true);
  });

  it.each([
    ["no public prefix: server only", "STRIPE_SECRET_KEY"],
    ["no public prefix", "DATABASE_PASSWORD"],
    ["a prefix that only looks alike", "MY_NEXT_PUBLIC_API_SECRET"],
    ["Supabase anon key", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
    ["Stripe publishable key", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"],
    ["a public key", "VITE_VAPID_PUBLIC_KEY"],
    ["a public key written bare", "PUBLIC_KEY"],
    ["a captcha site key", "NEXT_PUBLIC_RECAPTCHA_SITE_KEY"],
    ["a search-only key", "NEXT_PUBLIC_ALGOLIA_SEARCH_KEY"],
    ["Sentry DSN", "NEXT_PUBLIC_SENTRY_DSN"],
    ["Firebase web config", "VITE_FIREBASE_API_KEY"],
    ["analytics measurement id", "NEXT_PUBLIC_MEASUREMENT_TOKEN"],
    ["analytics", "REACT_APP_ANALYTICS_KEY"],
    ["Google Tag Manager", "NEXT_PUBLIC_GTM_KEY"],
    ["a URL", "NEXT_PUBLIC_TOKEN_URL"],
    ["an id", "NEXT_PUBLIC_API_KEY_ID"],
    ["a name", "VITE_TOKEN_COOKIE_NAME"],
    ["a flag", "NEXT_PUBLIC_SECRET_ENABLED"],
    ["an OAuth client id", "NEXT_PUBLIC_GITHUB_CLIENT_ID"],
    ["only the prefix says public", "NEXT_PUBLIC_API_URL"],
    ["a plain setting", "VITE_APP_TITLE"],
  ])("%s: %s is not reported", (_why, name) => {
    expect(isPublicEnvSecretName(name)).toBe(false);
  });

  it("the prefix list is the six browser prefixes", () => {
    expect(publicEnvPrefix("NEXT_PUBLIC_X")).toBe("NEXT_PUBLIC_");
    expect(publicEnvPrefix("VITE_X")).toBe("VITE_");
    expect(publicEnvPrefix("REACT_APP_X")).toBe("REACT_APP_");
    expect(publicEnvPrefix("EXPO_PUBLIC_X")).toBe("EXPO_PUBLIC_");
    expect(publicEnvPrefix("GATSBY_X")).toBe("GATSBY_");
    expect(publicEnvPrefix("PUBLIC_X")).toBe("PUBLIC_");
    expect(publicEnvPrefix("X_PUBLIC_X")).toBeUndefined();
  });
});

describe("looksLikeSetSecretValue", () => {
  it.each(["Zk3fQ9vL2mXp8TnR4wYb7sD1", "hunter2hunter2", "abcd1234efgh5678"])("%s is a real-looking value", (value) => {
    expect(looksLikeSetSecretValue(value)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["spaces only", "   "],
    ["too short", "abc"],
    ["a placeholder", "your-api-key-here"],
    ["a placeholder word", "changeme"],
    ["a reference", "${STRIPE_SECRET}"],
    ["a shell reference", "$STRIPE_SECRET"],
    ["a windows reference", "%STRIPE_SECRET%"],
    ["a sample", "example-token-value"],
    ["a flag", "true"],
    ["a number", "1234567890"],
    ["a Stripe publishable key", "pk_live_abcdefghij1234567890"],
    ["a Mapbox public token", "pk.eyJ1IjoiYWJjIn0.abcdef"],
    ["a Google web key", "AIzaSyA-abcdefghijklmnopqrstuv"],
  ])("%s is not", (_why, value) => {
    expect(looksLikeSetSecretValue(value)).toBe(false);
  });
});

describe("publicEnvSecretsInEnvFile", () => {
  const file = [
    "# comment",
    "NEXT_PUBLIC_SITE_URL=http://localhost:3000",
    "NEXT_PUBLIC_API_SECRET=Zk3fQ9vL2mXp8TnR4wYb7sD1",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.abcdefghij",
    'export VITE_ADMIN_PASSWORD="hunter2hunter2"',
    "REACT_APP_AUTH_TOKEN=",
    "NEXT_PUBLIC_STRIPE_SECRET_KEY=your-key-here",
    "PUBLIC_GITHUB_TOKEN = ghp_abcdefghijklmnopqrstuvwxyz123456",
    "STRIPE_SECRET_KEY=sk_live_abcdefghijklmnop1234",
  ].join("\n");

  it("reports names and lines of real-looking values only", () => {
    expect(publicEnvSecretsInEnvFile(file)).toEqual([
      { name: "NEXT_PUBLIC_API_SECRET", line: 3 },
      { name: "VITE_ADMIN_PASSWORD", line: 5 },
      { name: "PUBLIC_GITHUB_TOKEN", line: 8 },
    ]);
  });

  it("never returns a value", () => {
    expect(JSON.stringify(publicEnvSecretsInEnvFile(file))).not.toMatch(/Zk3f|hunter2|ghp_/);
  });

  it("CRLF line endings give the same lines", () => {
    expect(publicEnvSecretsInEnvFile(file.replace(/\n/g, "\r\n"))).toEqual(publicEnvSecretsInEnvFile(file));
  });

  it("a suppressed line is skipped", () => {
    expect(publicEnvSecretsInEnvFile(file, (line) => line === 3).map((found) => found.line)).toEqual([5, 8]);
  });
});

describe("publicEnvSecretReads", () => {
  it("reads in code, by dot and by bracket, with the line", () => {
    const source = [
      "const a = process.env.NEXT_PUBLIC_API_SECRET;",
      "const b = import.meta.env.VITE_ADMIN_PASSWORD;",
      "const c = process.env[\"REACT_APP_AUTH_TOKEN\"];",
      "const d = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;",
      "const e = process.env.STRIPE_SECRET_KEY;",
    ].join("\n");
    expect(publicEnvSecretReads("src/a.ts", source)).toEqual([
      { name: "NEXT_PUBLIC_API_SECRET", line: 1 },
      { name: "VITE_ADMIN_PASSWORD", line: 2 },
      { name: "REACT_APP_AUTH_TOKEN", line: 3 },
    ]);
  });

  it.each([
    ["a line comment", "// process.env.NEXT_PUBLIC_API_SECRET"],
    ["a block comment", "/* process.env.NEXT_PUBLIC_API_SECRET */"],
    ["a string", "const s = \"process.env.NEXT_PUBLIC_API_SECRET\";"],
    ["a template literal", "const s = `process.env.NEXT_PUBLIC_API_SECRET`;"],
  ])("%s is not a read", (_why, source) => {
    expect(publicEnvSecretReads("src/a.ts", source)).toEqual([]);
  });

  it("JSX text is not a read, but code after it is", () => {
    const source = "export const A = () => <p>Don't set process.env.NEXT_PUBLIC_API_SECRET</p>;\nconst k = process.env.NEXT_PUBLIC_API_SECRET;\n";
    expect(publicEnvSecretReads("src/A.tsx", source)).toEqual([{ name: "NEXT_PUBLIC_API_SECRET", line: 2 }]);
  });

  it("a Windows-style path and CRLF give the same answer as POSIX and LF", () => {
    const source = "const a = process.env.NEXT_PUBLIC_API_SECRET;\r\nconst b = import.meta.env.VITE_ADMIN_PASSWORD;\r\n";
    expect(publicEnvSecretReads("src\\app\\A.tsx", source)).toEqual(publicEnvSecretReads("src/app/A.tsx", source.replace(/\r\n/g, "\n")));
  });
});
