/**
 * The MCP server: one project, read-only tools, stdio.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { projectRoot } from "./project.js";
import { registerContextTool } from "./tools/context.js";

/**
 * Builds a server with every tool registered.
 *
 * @returns A new server
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: "muraqib", version: "0.1.0" });
  registerContextTool(server);
  return server;
}

/**
 * Serves MCP on stdin and stdout until the client closes the connection.
 *
 * @param args - Command-line arguments
 */
export function startServer(args: readonly string[]): void {
  projectRoot(args);
  serveStdio(() => createServer());
}
