import { afterEach, describe, expect, test, vi } from "vitest";
import { ASCII_ENV, installAsciiOutput, shouldUseAscii, toAscii, wantsMachineOutput } from "../../../src/shared/ascii.js";

describe("toAscii", () => {
  test("turns box lines, check marks, severity circles and arrows into ASCII", () => {
    expect(toAscii("╔══╗\n║ x ║\n╚══╝")).toBe("+--+\n| x |\n+--+");
    expect(toAscii("┌─┬─┐│├┤└┴┘┼")).toBe("+-+-+|+++++ +".replace(" ", "").replace(" ", ""));
    expect(toAscii("✅ done ❌ bad ⚠️ care ✓ ✗ ✔️ ✖")).toBe("[ok] done [x] bad [!] care [ok] [x] [ok] [x]");
    expect(toAscii("🔴 🟠 🟡 🔵")).toBe("(critical) (high) (warning) (info)");
    expect(toAscii("a → b • c … d — e")).toBe("a -> b * c ... d - e");
  });

  test("turns typographic quotes, angle quotes and the multiplication sign into ASCII", () => {
    expect(toAscii("a \u203A b \u2039 c")).toBe("a > b < c");
    expect(toAscii("\u2018x\u2019 \u201Cy\u201D 3\u00D7")).toBe("'x' \"y\" 3x");
  });

  test("drops decorative pictographs with the space after them", () => {
    expect(toAscii("🛡️ Muraqib")).toBe("Muraqib");
    expect(toAscii("⏱️  Generated")).toBe("Generated");
    expect(toAscii("  📁 Project Root: x\n📊 Summary")).toBe("  Project Root: x\nSummary");
    expect(toAscii("a 📦 b")).toBe("a b");
    expect(toAscii("🧑‍💻 dev")).toBe("dev");
  });

  test("never touches Arabic or other plain text", () => {
    const text = "مراقب — تقرير 100% é ü";
    expect(toAscii(text)).toBe("مراقب - تقرير 100% é ü");
    expect(toAscii("plain text")).toBe("plain text");
  });
});

describe("shouldUseAscii", () => {
  test("MURAQIB_ASCII=1 forces it on and 0 forces it off, whatever the platform or terminal", () => {
    expect(shouldUseAscii({ isTTY: true }, { [ASCII_ENV]: "1" }, "linux")).toBe(true);
    expect(shouldUseAscii({ isTTY: false }, { [ASCII_ENV]: "0" }, "win32")).toBe(false);
  });

  test("automatically on only for a piped stream on win32", () => {
    expect(shouldUseAscii({ isTTY: false }, {}, "win32")).toBe(true);
    expect(shouldUseAscii({}, {}, "win32")).toBe(true);
    expect(shouldUseAscii({ isTTY: true }, {}, "win32")).toBe(false);
    expect(shouldUseAscii({ isTTY: false }, {}, "linux")).toBe(false);
  });

  test("any other value of the variable means automatic", () => {
    expect(shouldUseAscii({ isTTY: false }, { [ASCII_ENV]: "maybe" }, "win32")).toBe(true);
    expect(shouldUseAscii({ isTTY: true }, { [ASCII_ENV]: "" }, "linux")).toBe(false);
  });

  test("defaults to the real environment and platform", () => {
    expect(typeof shouldUseAscii({ isTTY: true })).toBe("boolean");
  });
});

describe("wantsMachineOutput", () => {
  test("detects json and sarif output in every spelling", () => {
    expect(wantsMachineOutput(["audit", "--json"])).toBe(true);
    expect(wantsMachineOutput(["--sarif"])).toBe(true);
    expect(wantsMachineOutput(["--format", "json"])).toBe(true);
    expect(wantsMachineOutput(["--format=sarif"])).toBe(true);
    expect(wantsMachineOutput(["--format", "text"])).toBe(false);
    expect(wantsMachineOutput(["--format"])).toBe(false);
    expect(wantsMachineOutput([])).toBe(false);
  });
});

describe("installAsciiOutput", () => {
  const originalOut = process.stdout.write;
  const originalErr = process.stderr.write;
  afterEach(() => {
    process.stdout.write = originalOut;
    process.stderr.write = originalErr;
    vi.restoreAllMocks();
  });

  test("does nothing for machine-readable output or when the fallback is off", () => {
    expect(installAsciiOutput(["--json"], { [ASCII_ENV]: "1" }, "linux")).toEqual([]);
    expect(installAsciiOutput([], { [ASCII_ENV]: "0" }, "linux")).toEqual([]);
    expect(process.stdout.write).toBe(originalOut);
  });

  test("converts text written to both streams, passes bytes through, and patches each stream once", () => {
    const seenOut: unknown[] = [];
    const seenErr: unknown[] = [];
    process.stdout.write = ((c: unknown) => { seenOut.push(c); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((c: unknown) => { seenErr.push(c); return true; }) as typeof process.stderr.write;
    expect(installAsciiOutput([], { [ASCII_ENV]: "1" }, "linux")).toEqual(["stdout", "stderr"]);
    expect(installAsciiOutput([], { [ASCII_ENV]: "1" }, "linux")).toEqual([]);
    process.stdout.write("✅ ok ═");
    process.stderr.write("❌ no");
    const bytes = new Uint8Array([1, 2]);
    process.stdout.write(bytes);
    expect(seenOut).toEqual(["[ok] ok -", bytes]);
    expect(seenErr).toEqual(["[x] no"]);
  });
});
