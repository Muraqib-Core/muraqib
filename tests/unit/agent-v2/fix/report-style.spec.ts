import { describe, expect, test } from "vitest";
import { styleForTerminal } from "../../../../src/agent-v2/fix/report-style.js";

// eslint-disable-next-line no-control-regex
const plain = (text: string): string => text.replace(/\u001b\[[0-9;]*m/g, "");

describe("styleForTerminal", () => {
  test("wraps a long warning under its text without cutting a word", () => {
    const long = `   WARNING: ${"word ".repeat(30)}end`;
    const lines = plain(styleForTerminal(long, 50)).split("\n");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.length <= 50)).toBe(true);
    expect(lines.slice(1).every((line) => line.startsWith(" ".repeat(12) + "word") || line.startsWith(" ".repeat(12) + "end"))).toBe(true);
    expect(lines.join(" ").replace(/\s+/g, " ").trim()).toBe(long.replace(/\s+/g, " ").trim());
  });

  test("puts the commands to copy on their own lines and keeps a long path whole", () => {
    const path = `/tmp/${"a".repeat(120)}/fix.patch`;
    const out = plain(styleForTerminal(`Patch written to ${path} (apply with: git apply ${path})\n   catch: Keep it   (--choose 1=catch)`, 60));
    expect(out).toContain(path);
    expect(out).toContain(`\n  apply with: git apply`);
    expect(out).toContain("\n      --choose 1=catch");
  });

  test("shows a repeated checks line once, and a different one again", () => {
    const out = plain(styleForTerminal("   checked: audit ok\n[accepted] B\n   checked: audit ok\n   checked: audit ok, tsc ok", 90));
    expect(out.split("\n")).toEqual(["   checked: audit ok", "[accepted] B", "   checked: same as above", "   checked: audit ok, tsc ok"]);
  });

  test("never splits a command to copy, and shortens a section rule to a narrow window", () => {
    const path = `C:\\Users\\a b\\AppData\\Local\\Temp\\${"x".repeat(40)}\\fix.patch`;
    const out = plain(styleForTerminal(`── Fixes ${"─".repeat(60)}\nPatch written to ${path} (apply with: git apply ${path})`, 45)).split("\n");
    expect(out[0]).toHaveLength(45);
    expect(out).toContain(`  apply with: git apply ${path}`);
  });

  test("leaves quoted command output as it is", () => {
    const quoted = `   | ${"x ".repeat(80)}`;
    expect(plain(styleForTerminal(quoted, 40))).toBe(quoted);
  });

  test("changes colour only, never the words, of short lines", () => {
    const text = ["── Fixes ──", " ╱ ▟█▙ ╲   Muraqib agent fix (propose)", "[accepted] A", "[rejected] B", "[declined] C", "Decision needed for x: y", "   checked: audit ok"].join("\n");
    expect(plain(styleForTerminal(text, undefined))).toBe(text);
  });
});
