import { describe, expect, it } from "vitest";
import { hasTypeScriptTwin, isSecurityScanExcluded, SECURITY_PATTERN_EXTENSIONS } from "../../../../src/core/security-patterns/scan-paths.js";
import { ruleAppliesTo } from "../../../../src/utils/rule-extensions.js";

describe("extensions", () => {
  it.each(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"])("reads .%s", (extension) => {
    expect(ruleAppliesTo(SECURITY_PATTERN_EXTENSIONS, `src/a.${extension}`)).toBe(true);
    expect(ruleAppliesTo(SECURITY_PATTERN_EXTENSIONS, `src\\a.${extension.toUpperCase()}`)).toBe(true);
  });

  it("does not read other files", () => {
    expect(ruleAppliesTo(SECURITY_PATTERN_EXTENSIONS, "src/a.json")).toBe(false);
    expect(ruleAppliesTo(SECURITY_PATTERN_EXTENSIONS, "src/a.md")).toBe(false);
  });
});

describe("isSecurityScanExcluded", () => {
  const excluded = [
    "src/a.test.ts",
    "tests/a.js",
    "examples/server.js",
    "integration/http/app.ts",
    "packages/x/integration/app.ts",
    "scripts/build.js",
    "prisma/test-environment.js",
    "prisma/test-environment-postgis.mjs",
  ];
  const kept = ["src/server.ts", "app/api/route.ts", "src/integrations/stripe.ts", "src/scripting/run.ts", "src/test-utils-helper.ts", "api/index.js"];

  it.each(excluded)("skips %s", (file) => expect(isSecurityScanExcluded(file)).toBe(true));
  it.each(kept)("keeps %s", (file) => expect(isSecurityScanExcluded(file)).toBe(false));

  it.each(excluded)("skips the Windows form of %s", (file) => {
    expect(isSecurityScanExcluded(file.replace(/\//g, "\\"))).toBe(true);
    expect(isSecurityScanExcluded(`C:\\proj\\${file.replace(/\//g, "\\")}`)).toBe(true);
  });

  it.each(kept)("keeps the Windows form of %s", (file) => {
    expect(isSecurityScanExcluded(file.replace(/\//g, "\\"))).toBe(false);
  });
});

describe("hasTypeScriptTwin", () => {
  const known = new Set(["src/a.ts", "src/a.js", "src/b.js", "src/c.tsx", "src/c.jsx", "src/d.mts", "src/d.mjs", "src/e.cts", "src/e.cjs", "lib/f.js"]);

  it.each(["src/a.js", "src/c.jsx", "src/d.mjs", "src/e.cjs"])("%s is compiled output of its twin", (file) => {
    expect(hasTypeScriptTwin(file, known)).toBe(true);
  });

  it.each(["src/b.js", "lib/f.js", "src/a.ts", "src/c.tsx"])("%s has no twin", (file) => {
    expect(hasTypeScriptTwin(file, known)).toBe(false);
  });

  it("accepts a Windows path", () => {
    expect(hasTypeScriptTwin("src\\a.js", known)).toBe(true);
    expect(hasTypeScriptTwin("src\\b.js", known)).toBe(false);
  });
});
