import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const exec = vi.hoisted(() => vi.fn());
vi.mock("child_process", () => ({ execFileSync: exec }));

import { buildAuditContext, resetNpmVersionCache } from "../../../src/core/audit-context.js";

const saved = { CI: process.env.CI, NODE_ENV: process.env.NODE_ENV };
beforeEach(() => {
  exec.mockReset();
  exec.mockImplementation(() => Buffer.from("1.2.3\n"));
  resetNpmVersionCache();
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

describe("buildAuditContext environment", () => {
  it.each(["", "0", "false", "FALSE", " False "])("CI=%j is not CI", (v) => {
    process.env.CI = v;
    process.env.NODE_ENV = "development";
    expect(buildAuditContext("/tmp").environment).toBe("development");
  });
  it.each(["1", "true", "yes"])("CI=%s is ci", (v) => {
    process.env.CI = v;
    expect(buildAuditContext("/tmp").environment).toBe("ci");
  });
  it("unset CI + production", () => {
    delete process.env.CI;
    process.env.NODE_ENV = "production";
    expect(buildAuditContext("/tmp").environment).toBe("production");
  });
});

describe("buildAuditContext probing", () => {
  it("caches npm version across calls but not git", () => {
    buildAuditContext("/a");
    buildAuditContext("/b");
    const npmCalls = exec.mock.calls.filter((c) => String(c[0]).includes("npm"));
    // On win32 the program is a full path
    const gitCalls = exec.mock.calls.filter((c) => /(?:^|[\\/])git(?:\.exe)?$/.test(String(c[0])));
    expect(npmCalls).toHaveLength(1);
    expect(gitCalls).toHaveLength(4);
    expect(buildAuditContext("/c").npmVersion).toBe("1.2.3");
  });
  it("runs npm on win32 by a full path and keeps the timeout", () => {
    const orig = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      buildAuditContext("/a");
    } finally {
      Object.defineProperty(process, "platform", orig);
    }
    const call = exec.mock.calls.find((c) => String(c[0]).includes("npm"));
    expect(String(call?.[0])).toMatch(/[\\/]npm\.(?:exe|cmd)/i);
    expect(call?.[2]).toMatchObject({ timeout: 5000 });
  });
  it("falls back to unknown/undefined when probes fail and does not cache failure", () => {
    exec.mockImplementation(() => { throw new Error("nope"); });
    const ctx = buildAuditContext("/a");
    expect(ctx.npmVersion).toBe("unknown");
    expect(ctx.gitBranch).toBeUndefined();
    buildAuditContext("/a");
    expect(exec.mock.calls.filter((c) => String(c[0]).includes("npm"))).toHaveLength(2);
  });
});
