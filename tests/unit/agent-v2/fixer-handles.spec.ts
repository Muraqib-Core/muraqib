import { describe, expect, test } from "vitest";
import type { AgentIssue } from "../../../src/agent/types.js";
import { DEFAULT_FIXERS, fixClassFor } from "../../../src/agent-v2/fix/registry.js";
import type { Fixer } from "../../../src/agent-v2/fix/types.js";
import { classifyIssue } from "../../../src/agent-v2/planner.js";
import type { FixClass } from "../../../src/agent-v2/types.js";

const mk = (module: string, code: string): AgentIssue => ({ id: `${module}|${code}`, module, code, severity: "warning", title: "t", message: "m", tags: [] });

/**
 * The classification as it was written in the planner before the fixers declared it; the oracle for "no behavior change".
 * The ASYNC_THEN_WITHOUT_CATCH line was added with the chain fixer, the CONFIG_EXPOSED_SECRET line with the .gitignore fixer. Two deliberate departures, tested below: a Bearer token, a Basic credential, a URL with credentials and a finding in a non-production path are `manual`.
 */
function legacyClassify(issue: AgentIssue): FixClass {
  if (issue.module === "async-guard" && ["ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT", "ASYNC_THEN_WITHOUT_CATCH"].includes(issue.code)) return "floating-promise";
  if (issue.module === "secret-guard" && issue.code.startsWith("SECRET_") && !["SECRET_ENV_VALUE", "SECRET_SCAN_INCOMPLETE", "SECRET_BEARER_TOKEN", "SECRET_BASIC_AUTH", "SECRET_URL_CREDENTIAL"].includes(issue.code)) return "hardcoded-secret";
  if (["ENV_UNDOCUMENTED", "ENV_EXAMPLE_MISSING"].includes(issue.code)) return "env-documentation";
  if (issue.module === "config-guard" && issue.code === "CONFIG_EXPOSED_SECRET") return "env-gitignore";
  return "manual";
}

const MODULES = ["async-guard", "secret-guard", "env-docs-guard", "env-guard", "config-guard", "scan", "other-guard", ""];
const CODES = [
  "ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT", "ASYNC_THEN_WITHOUT_CATCH", "ASYNC_OTHER", "SECRET_API_KEY", "SECRET_PASSWORD", "SECRET_PRIVATE_KEY", "SECRET_OAUTH_TOKEN",
  "SECRET_BEARER_TOKEN", "SECRET_BASIC_AUTH", "SECRET_URL_CREDENTIAL", "SECRET_ENV_VALUE", "SECRET_SCAN_INCOMPLETE", "SECRET", "secret_api_key", "ENV_UNDOCUMENTED", "ENV_EXAMPLE_MISSING", "ENV_INVALID", "CONFIG_EXPOSED_SECRET", "CONFIG_TRACKED_ENV_FILE", "OSV_VULNERABLE_DEPENDENCY", "",
];

/** Issues whose class depends on the setting named in the title, as the config guard writes it. */
const TITLED: AgentIssue[] = [
  { ...mk("config-guard", "CONFIG_MISSING_CONFIG"), title: "Configuration Issue: package.json › engines.node", file: "package.json" },
  { ...mk("config-guard", "CONFIG_UNSAFE_SETTING"), title: "Configuration Issue: tsconfig.json › noImplicitAny", file: "tsconfig.json" },
  { ...mk("dependency-guard", "DEPENDENCY_DEPRECATED_API"), message: "Deprecated API usage in src/a.ts: new Buffer() -> Use Buffer.from()" },
  mk("react-guard", "REACT_ASYNC_EFFECT"),
];

describe("fixers declare what they handle", () => {
  test("every registered fixer has a distinct class and handles at least one issue of it", () => {
    expect(new Set(DEFAULT_FIXERS.map((f) => f.fixClass)).size).toBe(DEFAULT_FIXERS.length);
    for (const fixer of DEFAULT_FIXERS) {
      const handled = [...MODULES.flatMap((m) => CODES.map((c) => mk(m, c))), ...TITLED].filter((i) => fixer.handles(i));
      expect(handled.length, fixer.fixClass).toBeGreaterThan(0);
    }
  });

  test("no issue is claimed by two fixers", () => {
    for (const module of MODULES) for (const code of CODES) expect(DEFAULT_FIXERS.filter((f) => f.handles(mk(module, code))).length, `${module}/${code}`).toBeLessThanOrEqual(1);
  });

  test("classifyIssue gives the same class as the old hard-coded rules for every module/code pair", () => {
    for (const module of MODULES) for (const code of CODES) expect(classifyIssue(mk(module, code)), `${module}/${code}`).toBe(legacyClassify(mk(module, code)));
  });
});

describe("secret findings the fixer leaves to a person", () => {
  const secret = (code: string, file?: string): AgentIssue => ({ ...mk("secret-guard", code), ...(file === undefined ? {} : { file }) });

  test("a Bearer token is manual, in any path", () => {
    expect(classifyIssue(secret("SECRET_BEARER_TOKEN", "src/http.ts"))).toBe("manual");
    expect(classifyIssue(secret("SECRET_BEARER_TOKEN"))).toBe("manual");
  });

  test.each(["SECRET_BASIC_AUTH", "SECRET_URL_CREDENTIAL"])("%s is manual, in any path", (code) => {
    expect(classifyIssue(secret(code, "src/http.ts"))).toBe("manual");
    expect(classifyIssue(secret(code))).toBe("manual");
  });

  test.each(["tests/a.ts", "src/a.test.ts", "src/a.spec.ts", "packages/x/tests/a.ts", "examples/app/a.ts", "bench/a.ts", "docs/a.ts", "src/__mocks__/a.ts", "tests\\a.ts"])(
    "a secret in %s is manual",
    (file) => {
      expect(classifyIssue(secret("SECRET_API_KEY", file))).toBe("manual");
    }
  );

  test.each(["src/a.ts", "lib/config.ts", "packages/x/src/a.ts", "src/testing.ts"])("a secret in %s is still hardcoded-secret", (file) => {
    expect(classifyIssue(secret("SECRET_API_KEY", file))).toBe("hardcoded-secret");
    expect(classifyIssue(secret("SECRET_PASSWORD", file))).toBe("hardcoded-secret");
  });
});

describe("fixClassFor", () => {
  test("is manual when no fixer handles the issue, and the first handling fixer wins", () => {
    const fake = (fixClass: FixClass, yes: boolean): Fixer => ({ fixClass, handles: () => yes, propose: () => [] });
    expect(fixClassFor(mk("x", "Y"), [fake("hardcoded-secret", false)])).toBe("manual");
    expect(fixClassFor(mk("x", "Y"), [])).toBe("manual");
    expect(fixClassFor(mk("x", "Y"), [fake("env-documentation", true), fake("floating-promise", true)])).toBe("env-documentation");
  });

  test("a scan-layer issue is manual", () => {
    expect(fixClassFor(mk("scan", "OSV_VULNERABLE_DEPENDENCY"))).toBe("manual");
  });
});
