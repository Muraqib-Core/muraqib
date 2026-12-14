import { describe, expect, it } from "vitest";
import { isScannableFile } from "../../../src/core/secret-guard.js";
import { isNonProductionPath, isTestPath } from "../../../src/utils/non-production-path.js";
import { mayContainJsx } from "../../../src/utils/jsx-text.js";
import { findAsyncEffects } from "../../../src/core/react-guard.js";
import { SOURCE_SCAN_IGNORED_DIRS, STATIC_ASSET_DIR } from "../../../src/shared/constants.js";

/** The same path written with POSIX separators and with Windows backslashes (and a drive letter). */
const pairs: ReadonlyArray<readonly [string, string]> = [
  ["src/app/Button.test.tsx", "src\\app\\Button.test.tsx"],
  ["src/app/Button.spec.jsx", "src\\app\\Button.spec.jsx"],
  ["src/__tests__/a.mjs", "src\\__tests__\\a.mjs"],
  ["packages/x/tests/a.cts", "packages\\x\\tests\\a.cts"],
  ["public/mockServiceWorker.js", "public\\mockServiceWorker.js"],
  ["build/out.js", "C:\\proj\\build\\out.js"],
  ["src/app/Button.tsx", "src\\app\\Button.tsx"],
  ["src/index.mts", "C:\\proj\\src\\index.mts"],
];

describe("Windows-style paths give the same answer as POSIX paths", () => {
  it.each(pairs)("isTestPath(%s)", (posix, win) => {
    expect(isTestPath(win)).toBe(isTestPath(posix));
  });

  it.each(pairs)("isNonProductionPath(%s)", (posix, win) => {
    expect(isNonProductionPath(win)).toBe(isNonProductionPath(posix));
  });

  it.each(pairs)("mayContainJsx(%s)", (posix, win) => {
    expect(mayContainJsx(win)).toBe(mayContainJsx(posix));
  });

  it("react-guard reads the same lines in a CRLF file as in an LF file", () => {
    const source = "export function A() {\n  useEffect(async () => { await a(); }, []);\n  return <p>Don't</p>;\n}\n";
    expect(findAsyncEffects(source.replace(/\n/g, "\r\n"))).toEqual(findAsyncEffects(source));
  });

  it("react-guard skips a Windows-style test path like a POSIX one", () => {
    expect(isNonProductionPath("src\\__tests__\\A.tsx")).toBe(true);
    expect(isNonProductionPath("src\\components\\A.tsx")).toBe(false);
  });

  it("recognises test files written with backslashes", () => {
    expect(isTestPath("src\\app\\Button.test.tsx")).toBe(true);
    expect(isNonProductionPath("src\\app\\Button.tsx")).toBe(false);
  });

  it.each(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb"])("isScannableFile skips %s under a backslash path", (name) => {
    expect(isScannableFile(`apps\\web\\${name}`)).toBe(isScannableFile(`apps/web/${name}`));
    expect(isScannableFile(`apps\\web\\${name}`)).toBe(false);
  });

  it("scans an ordinary source file under a backslash path", () => {
    expect(isScannableFile("src\\app\\Button.tsx")).toBe(true);
  });

  it("keeps the default excluded folders as plain names, so a `**/<dir>/**` glob matches at any depth", () => {
    expect(STATIC_ASSET_DIR).toBe("public");
    for (const dir of ["build", "out", ".next", "storybook-static"]) {
      expect(SOURCE_SCAN_IGNORED_DIRS).toContain(dir);
      expect(dir).not.toMatch(/[\\/]/);
    }
  });
});
