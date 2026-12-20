import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { isMainModule, isWithinRoot, relativePosix, toPosix } from "../../../src/shared/paths.js";

// These run on every OS: path.win32 / path.posix are pure and a fake platform is passed in, so Windows rules are
// checked on Linux without a Windows machine. They show the logic, not that a real Windows console behaves.

describe("relativePosix", () => {
  it("writes a Windows relative path with forward slashes", () => {
    expect(relativePosix("C:\\work\\app", "C:\\work\\app\\src\\img\\big.png", path.win32)).toBe("src/img/big.png");
  });

  it("gives the same text for the POSIX flavour", () => {
    expect(relativePosix("/work/app", "/work/app/src/img/big.png", path.posix)).toBe("src/img/big.png");
  });

  it("keeps `..` steps and returns an empty string for the same folder", () => {
    expect(relativePosix("C:\\work\\app", "C:\\work\\other\\a.ts", path.win32)).toBe("../other/a.ts");
    expect(relativePosix("C:\\work\\app", "C:\\work\\app", path.win32)).toBe("");
  });

  it("ignores drive-letter case on win32 as Windows does", () => {
    expect(relativePosix("c:\\work\\app", "C:\\Work\\App\\a.ts", path.win32)).toBe("a.ts");
  });
});

describe("isWithinRoot with a path flavour", () => {
  it("accepts children and the root itself on win32", () => {
    expect(isWithinRoot("C:\\p", "C:\\p", path.win32)).toBe(true);
    expect(isWithinRoot("C:\\p", "C:\\p\\src\\a.ts", path.win32)).toBe(true);
  });

  it("rejects siblings, parents and another drive on win32", () => {
    expect(isWithinRoot("C:\\p", "C:\\p-sibling\\a.ts", path.win32)).toBe(false);
    expect(isWithinRoot("C:\\p\\src", "C:\\p\\a.ts", path.win32)).toBe(false);
    expect(isWithinRoot("C:\\p", "D:\\p\\a.ts", path.win32)).toBe(false);
  });

  it("compares case-insensitively on win32 but not on posix", () => {
    expect(isWithinRoot("C:\\Project", "c:\\project\\a.ts", path.win32)).toBe(true);
    expect(isWithinRoot("/Project", "/project/a.ts", path.posix)).toBe(false);
  });
});

describe("toPosix on Windows spellings", () => {
  it("turns backslashes into slashes whatever the host", () => {
    expect(toPosix("src\\core\\a.ts")).toBe("src/core/a.ts");
  });
});

describe("isMainModule", () => {
  it("is false without a script path", () => {
    expect(isMainModule("file:///a/b.js", undefined, "linux")).toBe(false);
    expect(isMainModule("file:///a/b.js", "", "linux")).toBe(false);
  });

  it("matches a POSIX script, including a space encoded as %20", () => {
    expect(isMainModule("file:///opt/my%20app/cli.js", "/opt/my app/cli.js", "linux")).toBe(true);
    expect(isMainModule("file:///opt/app/cli.js", "/opt/app/other.js", "linux")).toBe(false);
  });

  it("matches a Windows script whatever the drive-letter case or slash style", () => {
    expect(isMainModule("file:///C:/Users/Dev/app/cli.js", "c:\\Users\\Dev\\app\\cli.js", "win32")).toBe(true);
    expect(isMainModule("file:///C:/Users/Dev/My%20App/cli.js", "C:/Users/Dev/My App/cli.js", "win32")).toBe(true);
    expect(isMainModule("file:///C:/Users/Dev/app/cli.js", "C:\\Users\\Dev\\app\\other.js", "win32")).toBe(false);
  });

  it("is false for a URL that is not a file URL", () => {
    expect(isMainModule("https://example.com/cli.js", "/x/cli.js", "linux")).toBe(false);
  });

  it("agrees with the real host for a real file URL", () => {
    const file = path.resolve("some", "script.js");
    expect(isMainModule(pathToFileURL(file).href, file)).toBe(true);
  });
});
