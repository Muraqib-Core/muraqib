import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { performConfigAuditInternal } from "../../../src/core/config-audit.js";
import { checkEnvFiles } from "../../../src/core/config-env-files.js";
import type { ConfigIssue } from "../../../src/core/config-types.js";
import { readDocumentedKeys } from "../../../src/core/env-docs-guard.js";
import { findSecrets } from "../../../src/core/secret-detector.js";

describe("monorepo false positives", () => {
  let root = "";
  const put = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "muraqib-monorepo-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test.skipIf(process.platform === "win32")("a tracked link to an ignored .env is not a committed secret", () => {
    put(".gitignore", ".env\n!packages/db/.env\n");
    mkdirSync(join(root, "packages/db"), { recursive: true });
    symlinkSync("../../.env", join(root, "packages/db/.env"));
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    put(".env", `API_TOKEN=${"q7Rk2Lm9".repeat(4)}\n`);
    const issues: ConfigIssue[] = [];
    checkEnvFiles(root, issues, []);
    expect(issues).toEqual([]);
  });

  test("per-workspace tsconfig files make a root one unnecessary", () => {
    put("package.json", JSON.stringify({ workspaces: ["packages/*"], devDependencies: { typescript: "5.0.0" } }));
    put("packages/a/tsconfig.json", "{}");
    put("packages/a/index.ts", "export const a = 1;\n");
    expect(performConfigAuditInternal(root).issues.filter((issue) => issue.file === "tsconfig.json")).toEqual([]);
  });

  test("templates beside .env.example document variables too", () => {
    put(".env.appStore.example", "APP_ID=\n");
    expect(readDocumentedKeys(root)).toBeUndefined();
    put(".env.example", "A=\n");
    put(".env.local", "SECRET_ONE=\n");
    expect([...(readDocumentedKeys(root) ?? [])].sort()).toEqual(["A", "APP_ID"]);
  });

  test.each(["现在请输入您的密码。", "現在のパスワードを確認して開始します。", "รหัสผ่านของคุณไม่ถูกต้อง"])("translated text is not a password: %s", (text) => {
    expect(findSecrets(`{"confirm_password": "${text}"}`, { ignorePlaceholders: true })).toEqual([]);
  });

  test("a declared stand-in is dropped, a random value is not", () => {
    const line = (value: string) => findSecrets(`STRIPE_WEBHOOK_SECRET = "${value}"`, { ignorePlaceholders: true });
    expect(line("MOCK_STRIPE_WEBHOOK_SECRET")).toEqual([]);
    expect(line("q7Rk2Lm9Xc4Vb7Nj1Kp6Ws3Y")).not.toEqual([]);
  });
});
