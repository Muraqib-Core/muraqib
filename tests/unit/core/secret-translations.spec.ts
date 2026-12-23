import { describe, expect, test } from "vitest";
import { findSecrets } from "../../../src/core/secret-detector.js";
import { isPlaceholder } from "../../../src/core/secret-values.js";

const passwords = (line: string, data: boolean): number =>
  findSecrets(line, { ignorePlaceholders: true, includeHeuristics: false, skipLabelValues: data }).filter((m) => m.type === "password").length;

describe("translation files and message keys are not secrets", () => {
  test.each([
    '"confirm-password": "パスワード(確認)",',
    '"incorrect-username-password": "ユーザー名またはパスワードが間違っています。",',
    '"new-password": "新密码（至少8个字符）。",',
    '"password": "ពាក្យសម្ងាត់ (2FA)",',
  ])("a translated sentence in a data file: %s", (line) => {
    expect(passwords(line, true)).toBe(0);
  });

  test.each([
    "password: 'label.password',",
    "currentPassword: 'label.current-password',",
    "noMatchPassword: 'message.no-match-password',",
    "const newPassword = 'auth.reset.new_password';",
  ])("a message key in code: %s", (line) => {
    expect(passwords(line, false)).toBe(0);
  });

  test.each([
    ['"password": "Tr0ub4dor&3xyz",', true],
    ['"password": "Pässwörd-9!x",', true],
    ["password: 'S3cr3t.value.password9',", false],
    ["password: 'Xk9#mP2$vL7q',", false],
  ])("a real password is still reported: %s", (line, data) => {
    expect(passwords(line as string, data as boolean)).toBe(1);
  });

  test("a replace-me value is a placeholder", () => {
    expect(isPlaceholder("replace-me-with-a-random-string")).toBe(true);
    expect(isPlaceholder("replacement-Kx81")).toBe(false);
  });
});
