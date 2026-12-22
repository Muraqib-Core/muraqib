import { describe, expect, it } from "vitest";
import { AuditOrchestrator } from "../../../src/core/orchestrator.js";
import { GuardFactory } from "../../../src/core/guard-factory.js";
import { BaseGuard } from "../../../src/core/base-guard.js";
import type { AuditContext, AuditResult } from "../../../src/core/types.js";

const context: AuditContext = {
  projectRoot: "/test/project",
  timestamp: 1,
  environment: "development",
  nodeVersion: process.version,
  npmVersion: "9.0.0",
  gitBranch: "main",
  gitCommit: "abc123",
};

class PluginGuard extends BaseGuard {
  constructor(module: string, ctx?: AuditContext) {
    super(module, ctx);
  }
  async execute(): Promise<AuditResult> {
    return this.issues(
      [{ code: "PLUGIN", severity: "warning", title: "Plugin finding", message: this.context?.projectRoot ?? "no context", tags: ["plugin"] }],
      "plugin ran"
    );
  }
}

class ThrowingGuard extends BaseGuard {
  constructor() {
    super("throwing-plugin");
  }
  async execute(): Promise<AuditResult> {
    throw new Error("boom");
  }
}

const modules = (results: AuditResult[]): string[] => results.map((r) => r.module);

describe("custom guards", () => {
  it("GuardFactory.createAllGuards appends registered guards after the built-in ones", () => {
    const factory = GuardFactory.create(context);
    const before = factory.createAllGuards({}).length;
    const instance = new PluginGuard("instance-plugin", context);
    expect(factory.registerGuard(instance)).toBe(factory);
    const guards = factory.createAllGuards({});
    expect(guards).toHaveLength(before + 1);
    expect(guards[guards.length - 1]).toBe(instance);
  });

  it("a provider function receives the run's context", () => {
    const factory = GuardFactory.create(context).registerGuard((ctx) => new PluginGuard("fn-plugin", ctx));
    const guards = factory.createAllGuards({});
    expect(guards[guards.length - 1]?.getModule()).toBe("fn-plugin");
  });

  it("registrations are per factory, not global", () => {
    GuardFactory.create(context).registerGuard(new PluginGuard("only-here", context));
    const other = GuardFactory.create(context).createAllGuards({});
    expect(other.map((g) => g.getModule())).not.toContain("only-here");
  });

  it("AuditOrchestrator runs customGuards and reports their issues", async () => {
    const result = await AuditOrchestrator.create(context, {
      customGuards: [(ctx) => new PluginGuard("fn-plugin", ctx), new PluginGuard("instance-plugin", context)],
    }).execute();
    expect(result.success).toBe(true);
    expect(modules(result.results)).toEqual(expect.arrayContaining(["fn-plugin", "instance-plugin"]));
    const mine = result.issues.filter((i) => i.code === "PLUGIN");
    expect(mine).toHaveLength(2);
    expect(mine[0]?.message).toBe("/test/project");
  });

  it("moduleFilter and skipModules apply to custom guards", async () => {
    const customGuards = [(ctx: AuditContext) => new PluginGuard("alpha-plugin", ctx), (ctx: AuditContext) => new PluginGuard("beta-plugin", ctx)];
    const only = await AuditOrchestrator.create(context, { customGuards, moduleFilter: ["alpha"] }).execute();
    expect(modules(only.results)).toEqual(["alpha-plugin"]);
    const skipped = await AuditOrchestrator.create(context, { customGuards, skipModules: ["alpha"] }).execute();
    expect(modules(skipped.results)).toContain("beta-plugin");
    expect(modules(skipped.results)).not.toContain("alpha-plugin");
  });

  it("a custom guard that throws while running fails only its own module", async () => {
    const result = await AuditOrchestrator.create(context, {
      customGuards: [new ThrowingGuard(), new PluginGuard("fine-plugin", context)],
    }).execute();
    expect(result.success).toBe(true);
    expect(result.results.find((r) => r.module === "throwing-plugin")?.status).toBe("error");
    expect(result.results.find((r) => r.module === "fine-plugin")?.status).toBe("warning");
  });

  it("a provider that throws makes the audit fail with its message", async () => {
    const result = await AuditOrchestrator.create(context, {
      customGuards: [() => { throw new Error("bad provider"); }],
    }).execute();
    expect(result.success).toBe(false);
    expect(result.error).toBe("bad provider");
  });
});
