import { describe, expect, it } from "vitest";
import { sidebarRows } from "../src/core/sidebar.js";
import { makeReport } from "./fixtures.js";

describe("sidebarRows", () => {
  it("is empty before the first audit so the welcome button shows", () => {
    expect(sidebarRows({ kind: "idle" }, "en")).toEqual([]);
  });

  it("shows progress while running and offers a retry after a failure", () => {
    expect(sidebarRows({ kind: "running" }, "en")[0]?.icon).toBe("sync~spin");
    expect(sidebarRows({ kind: "failed", message: "x" }, "en").at(-1)?.command).toBe("muraqib.runAudit");
  });

  it("lists the verdict, each severity count, the report and a rerun", () => {
    const rows = sidebarRows({ kind: "done", report: makeReport() }, "en");
    expect(rows.map((row) => row.label)).toEqual(["Fail", "Critical: 1", "Error: 1", "Warning: 1", "Info: 1", "Open report", "Run audit"]);
  });

  it("follows the report verdict and reliability, in Arabic too", () => {
    expect(sidebarRows({ kind: "done", report: makeReport({ verdict: "pass" }) }, "en")[0]?.icon).toBe("pass");
    expect(sidebarRows({ kind: "done", report: makeReport({ ok: false }) }, "en")[0]?.icon).toBe("alert");
    expect(sidebarRows({ kind: "done", report: makeReport() }, "ar")[0]?.label).toBe("فاشل");
  });
});
