/**
 * The MCP server: one project, read-only tools, stdio.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { projectRoot } from "./project.js";
import { registerAuditTool } from "./tools/audit.js";
import { registerContextTool } from "./tools/context.js";

/**
 * Builds a server with every tool registered.
 *
 * @param root - The folder that may be audited
 * @returns A new server
 */
export function createServer(root: string): McpServer {
  const server = new McpServer({ name: "muraqib", version: "0.1.0" });
  registerContextTool(server);
  registerAuditTool(server, root);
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
