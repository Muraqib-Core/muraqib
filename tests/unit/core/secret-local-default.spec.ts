import { describe, expect, test } from "vitest";
import { findSecrets, isExposedEnvValue, isExposedPackageValue } from "../../../src/core/secret-detector.js";
import { isLocalDefaultCredentialUrl } from "../../../src/core/secret-values.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";

const NONE: ReadonlySet<string> = new Set<string>();
const OPTIONS = { includeHeuristics: false, ignorePlaceholders: true } as const;
// Built from pieces so this file never contains a literal that looks like a real credential.
const RANDOM = ["Zq8rT2", "vLmN4x", "Pw7Kd"].join("");
const assigned = (url: string): string => "return `DATABASE_URL=\"" + url + "\"`;";

describe("local database URL with a default password", () => {
  test.each([
    "postgresql://postgres:password@localhost:5432/${name}",
    "mysql://root:password@localhost:3306/${projectName}",
    "postgresql://postgres:postgres@127.0.0.1:5432/dev",
    "postgresql://app:app@[::1]:5432/dev",
    "postgresql://postgres:password@localhost:${port}/dev",
    "postgresql://postgres:${password}@localhost:5432/dev",
    "postgresql://localhost:5432/dev",
  ])("is not reported: %s", (url) => {
    expect(findSecrets(assigned(url), OPTIONS)).toEqual([]);
  });

  test.each([
    `postgresql://postgres:${RANDOM}@localhost:5432/dev`,
    `postgresql://postgres:password@db.internal:5432/dev`,
    `postgresql://postgres:${RANDOM}@db.internal:5432/\${name}`,
    `postgresql://postgres:password@localhost.example.com:5432/dev`,
    `postgresql://postgres:password@localhost:5432/dev?password=${RANDOM}`,
  ])("is still reported: %s", (url) => {
    expect(findSecrets(assigned(url), OPTIONS).map((m) => m.type)).toContain("db_credential");
  });

  test("is not an exposed env or package value, unless the password is real or the host is not local", () => {
    const local = "postgresql://postgres:password@localhost:5432/dev";
    expect(isExposedEnvValue("DATABASE_URL", local, NONE)).toBe(false);
    expect(isExposedPackageValue("databaseUrl", local)).toBe(false);
    expect(isExposedEnvValue("DATABASE_URL", `postgresql://postgres:${RANDOM}@localhost/dev`, NONE)).toBe(true);
    expect(isExposedEnvValue("DATABASE_URL", "postgresql://postgres:password@db.internal/dev", NONE)).toBe(true);
  });

  test("a staged .env line is silent for the local default and critical for a random password", async () => {
    const scan = async (text: string): Promise<string[]> => {
      const result = await new SecretGuard({ targets: [{ file: ".env", lines: [{ line: 1, text }] }] }).execute();
      return result.issues.map((i) => `${i.code}:${i.severity}`);
    };
    expect(await scan(`DATABASE_URL="mysql://root:password@localhost:3306/app"`)).toEqual([]);
    expect(await scan(`DATABASE_URL="mysql://root:${RANDOM}@localhost:3306/app"`)).toEqual(["SECRET_DB_CREDENTIAL:critical"]);
  });
});

describe("fill-in database URLs", () => {
  const scan = (url: string): number =>
    findSecrets(`export const env = \`DATABASE_URL='${url}'\`;`, { ignorePlaceholders: true }).length;

  test("ignores a URL whose host is a YOUR_..._HERE slot and has no password", () => {
    expect(scan("mysql://YOUR_MYSQL_URL_HERE?sslaccept=strict")).toBe(0);
  });

  test("still reports one that carries a password", () => {
    expect(scan("mysql://admin:Xk9qLm2Zr8Tw@YOUR_MYSQL_URL_HERE/db")).toBeGreaterThan(0);
  });
});

describe("file database URL", () => {
  test("ignores a SQLite file path, which carries no credential", () => {
    expect(findSecrets("content += 'DATABASE_URL=\"file:./db.sqlite\"';", OPTIONS)).toHaveLength(0);
  });
});

describe("hostile interpolated port", () => {
  test("stays fast on many unclosed port interpolations", () => {
    const value = `postgres://localhost${":${{".repeat(40_000)}`;
    const started = performance.now();
    isLocalDefaultCredentialUrl(value);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
