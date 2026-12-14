import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  configs: [] as unknown[],
  results: [] as Array<{ module: string; issues: unknown[] }>,
  scan: vi.fn(),
}));

vi.mock("../../../src/core/orchestrator.js", () => ({
  AuditOrchestrator: class {
    constructor(_ctx: unknown, config: unknown) {
      state.configs.push(config);
    }
    async execute(): Promise<unknown> {
      return { results: state.results };
    }
  },
}));
vi.mock("../../../src/core/audit-context.js", () => ({ buildAuditContext: () => ({}) }));
vi.mock("../../../src/scan/bridge.js", () => ({ runScanAudit: state.scan }));

import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";

describe("collectAuditResults", () => {
  beforeEach(() => {
    state.configs = [];
    state.results = [{ module: "security-guard", issues: [] }, { module: "dead-code-guard", issues: [] }];
    state.scan.mockReset();
    state.scan.mockResolvedValue({ result: { module: "scan", issues: [] }, report: { aiAdvisory: null } });
  });

  it("hands the module filter to the orchestrator so unselected guards never run", async () => {
    const { results } = await collectAuditResults({ projectRoot: "/p", modules: [" Security "] });
    expect(state.configs[0]).toMatchObject({ moduleFilter: ["security"] });
    expect(results.map((r) => r.module)).toEqual(["security-guard"]);
  });

  it("keeps the scan layer when it was explicitly requested, whatever the module filter", async () => {
    await collectAuditResults({ projectRoot: "/p", modules: ["security"], scan: true });
    await collectAuditResults({ projectRoot: "/p", scan: true });
    expect(state.scan).toHaveBeenCalledTimes(2);
  });

  it("does not run the scan layer unless requested", async () => {
    await collectAuditResults({ projectRoot: "/p" });
    expect(state.scan).not.toHaveBeenCalled();
  });
});
