/**
 * Tool definitions in the JSON-Schema shape shared by MCP, Anthropic tool use and OpenAI function
 * calling (`name` / `description` / `inputSchema`), plus a dispatcher for agent runtimes.
 */
import { FAIL_ON_LEVELS, isFailOnLevel } from "../core/audit-exit-code.js";
import { runAuditForAgent } from "./run-audit-for-agent.js";
import { getSystemContext } from "./system-context.js";
import { AGENT_REPORT_SCHEMA_VERSION, type AgentAuditOptions } from "./types.js";

export interface AgentToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const AUDIT_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    projectRoot: { type: "string", description: "Absolute path of the project to audit. Defaults to the working directory." },
    modules: { type: "array", items: { type: "string" }, description: "Only run modules whose name contains one of these strings (e.g. security, memory, docker)." },
    securityUrl: { type: "string", description: "Running service URL for HTTP security-header checks." },
    osv: { type: "boolean", description: "Include OSV dependency vulnerability scanning." },
    docker: { type: "boolean", description: "Include Docker discovery and Dockerfile analysis." },
    aiAdvisory: { type: "boolean", description: "Attach an AI remediation advisory (needs an API key)." },
    failOnWarning: { type: "boolean", description: "Treat warnings as a failing verdict (same as failOn \"warning\")." },
    failOn: { type: "string", enum: FAIL_ON_LEVELS, description: "Lowest severity that gives a failing verdict: critical, error (default), warning or info. The stricter of failOn and failOnWarning applies." },
    maxIssues: { type: "integer", minimum: 0, description: "Cap the returned issue list to keep context small." },
  },
} as const;

export const AGENT_TOOL_DEFINITIONS: readonly AgentToolDefinition[] = [
  {
    name: "muraqib_audit",
    description:
      `Audit a Node.js/TypeScript project for security, performance, dependency and configuration problems. Returns JSON (schemaVersion ${AGENT_REPORT_SCHEMA_VERSION}): { verdict: "pass"|"fail", summary, issues[] } where each issue has severity, file, line, message and a recommendation. Read-only; deterministic ordering; safe to re-run after fixing code.`,
    inputSchema: AUDIT_INPUT_SCHEMA,
  },
  {
    name: "muraqib_context",
    description: "Describe Muraqib's capabilities, modules, severity semantics and output schema so the agent can plan audits.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAuditInput(input: unknown): AgentAuditOptions {
  const src = isRecord(input) ? input : {};
  const out: AgentAuditOptions = {};
  if (typeof src.projectRoot === "string") out.projectRoot = src.projectRoot;
  if (Array.isArray(src.modules)) out.modules = src.modules.filter((m): m is string => typeof m === "string");
  if (typeof src.securityUrl === "string") out.securityUrl = src.securityUrl;
  for (const flag of ["osv", "docker", "aiAdvisory", "failOnWarning"] as const) {
    if (typeof src[flag] === "boolean") out[flag] = src[flag];
  }
  if (isFailOnLevel(src.failOn)) out.failOn = src.failOn;
  if (typeof src.maxIssues === "number" && Number.isInteger(src.maxIssues)) out.maxIssues = src.maxIssues;
  return out;
}

/** The error for a `failOn` that is not a severity level, so a typo cannot silently fall back to the default gate (the CLI exits 2 for the same input). */
function invalidFailOn(input: unknown): string | undefined {
  const failOn = isRecord(input) ? input.failOn : undefined;
  if (failOn === undefined || isFailOnLevel(failOn)) return undefined;
  return `Invalid failOn ${JSON.stringify(failOn)}. Expected one of: ${FAIL_ON_LEVELS.join(", ")}.`;
}

/** Execute a tool call by name. Unknown tools return an error object instead of throwing. */
export async function executeAgentTool(name: string, input: unknown): Promise<unknown> {
  switch (name) {
    case "muraqib_audit": {
      const invalid = invalidFailOn(input);
      if (invalid !== undefined) return { ok: false, error: invalid };
      return runAuditForAgent(parseAuditInput(input));
    }
    case "muraqib_context":
      return getSystemContext();
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
