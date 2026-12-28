/**
 * The MCP server: one project, read-only tools, stdio.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { projectRoot } from "./project.js";
import { registerAuditTool } from "./tools/audit.js";
import { registerContextTool } from "./tools/context.js";
import { registerVerifyTool } from "./tools/verify.js";
import type { Session } from "./session.js";

/**
 * Builds a server with every tool registered.
 *
 * @param root - The folder that may be audited
 * @returns A new server
 */
function createServer(root: string): McpServer {
  const server = new McpServer({ name: "muraqib", version: "0.1.0" });
  registerContextTool(server);
  const session: Session = new Map();
  registerAuditTool(server, root, session);
  registerVerifyTool(server, root, session);
  return server;
}

/**
 * Serves MCP on stdin and stdout until the client closes the connection.
 *
 * @param args - Command-line arguments
 */
export function startServer(args: readonly string[]): void {
  const root = projectRoot(args);
  serveStdio(() => createServer(root));
}
