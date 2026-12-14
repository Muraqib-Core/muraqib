/**
 * `src/agent`: the read-only audit API for external AI agents.
 *
 * It runs the v1 audit (guards, and the scan layer when `osv` / `docker` are asked for) and returns
 * one deterministic, machine-readable report (`runAuditForAgent`), plus the tool definitions and the
 * system context an agent needs to call it. It never edits a file, so it is safe to expose as a tool.
 *
 * Detection lives in v1 only (`src/core`, `src/scan`, `src/orchestrator`, `src/rules`); this module
 * reports what they found. Repairing issues is the job of `src/agent-v2`, which consumes this report.
 *
 * @module agent
 */
export * from "./types.js";
export { runAuditForAgent, buildAgentReport } from "./run-audit-for-agent.js";
export { getSystemContext, type SystemContext } from "./system-context.js";
export { AGENT_TOOL_DEFINITIONS, executeAgentTool, type AgentToolDefinition } from "./tool-definitions.js";
