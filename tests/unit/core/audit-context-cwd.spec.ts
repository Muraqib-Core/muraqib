import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const calls: { command: string; cwd: unknown }[] = [];
vi.mock("child_process", () => ({
  execFileSync: (command: string, _args: string[], options: { cwd?: unknown }) => {
    calls.push({ command, cwd: options.cwd });
    return Buffer.from("1.0.0\n");
  },
}));

const { buildAuditContext, resetNpmVersionCache } = await import("../../../src/core/audit-context.js");

describe("buildAuditContext and the audited project", () => {
  it("never probes npm from inside the project, where a planted npm.cmd would win on Windows", () => {
    resetNpmVersionCache();
    const project = path.resolve("some-untrusted-project");
    buildAuditContext(project);
    const npm = calls.filter((call) => call.command.startsWith("npm"));
    expect(npm).toHaveLength(1);
    expect(npm[0]?.cwd).toBe(path.dirname(process.execPath));
  });
});
