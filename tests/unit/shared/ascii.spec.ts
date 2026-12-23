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
    expect(toAscii("Resolution 🛡️\nnext")).toBe("Resolution \nnext");
    expect(toAscii("🧑‍💻 dev")).toBe("dev");
  });

  test("turns the symbols of @clack/prompts and of the reports into ASCII", () => {
    const symbols = "\u25C6\u25C7\u25CF\u25CB\u25FB\u25FC\u25A0\u25B2\u25D0\u2588\u256D\u256E\u256F\u2570\u2191\u2193\u2139\uFE0F\u00B7\u25C8 1\uFE0F\u20E3\u2028";
    expect(toAscii(symbols)).toMatch(/^[\x20-\x7e]*$/);
    expect(toAscii("\u256D\u2500\u256E")).toBe("+-+");
    expect(toAscii("\u2139 note \u00B7 more")).toBe("(i) note - more");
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

  test("covers the -f short form and the csv and html formats", () => {
    expect(wantsMachineOutput(["-f", "json"])).toBe(true);
    expect(wantsMachineOutput(["-f", "sarif"])).toBe(true);
    expect(wantsMachineOutput(["--format", "csv"])).toBe(true);
    expect(wantsMachineOutput(["--format=html"])).toBe(true);
    expect(wantsMachineOutput(["-f", "md"])).toBe(false);
  });

  test("treats the commands that always print JSON as machine output, but not a folder of that name", () => {
    for (const command of ["agent", "context", "tool-schema"]) expect(wantsMachineOutput(["-p", ".", command])).toBe(true);
    expect(wantsMachineOutput(["audit", "-p", "agent"])).toBe(false);
    expect(wantsMachineOutput(["resolve"])).toBe(false);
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
