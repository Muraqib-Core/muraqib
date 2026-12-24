import { getLabels } from "./labels.js";
import { SEVERITY_ORDER } from "./report-html.js";
import type { StatusState } from "./status.js";

/** One line of the Muraqib side bar view. */
export interface SidebarRow {
  label: string;
  /** Codicon name, without `$()`. */
  icon: string;
  /** Command run when the row is clicked. */
  command: "muraqib.runAudit" | "muraqib.showLastReport";
}

const SEVERITY_ICONS = { critical: "flame", error: "error", warning: "warning", info: "info" } as const;

/**
 * Rows of the side bar for a state. Before the first audit there are none, so VS Code shows the
 * welcome text with its Run Audit button.
 */
export function sidebarRows(state: StatusState, language: string | undefined): SidebarRow[] {
  const labels = getLabels(language);
  const runAgain: SidebarRow = { label: labels.runAudit, icon: "play", command: "muraqib.runAudit" };
  switch (state.kind) {
    case "idle":
      return [];
    case "running":
      return [{ label: labels.running, icon: "sync~spin", command: "muraqib.showLastReport" }];
    case "failed":
      return [{ label: labels.auditFailed, icon: "alert", command: "muraqib.showLastReport" }, runAgain];
    case "done": {
      const { report } = state;
      const passed = report.verdict === "pass";
      const verdict = report.ok !== true ? labels.auditFailed : passed ? labels.verdictPass : labels.verdictFail;
      return [
        { label: verdict, icon: report.ok !== true ? "alert" : passed ? "pass" : "error", command: "muraqib.showLastReport" },
        ...SEVERITY_ORDER.map((severity): SidebarRow => ({
          label: `${labels.severity[severity]}: ${report.summary[severity]}`,
          icon: SEVERITY_ICONS[severity],
          command: "muraqib.showLastReport",
        })),
        { label: labels.showReport, icon: "output", command: "muraqib.showLastReport" },
        runAgain,
      ];
    }
  }
}
