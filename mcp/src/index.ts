#!/usr/bin/env node
/**
 * `muraqib-mcp [--project <dir>]`: serves Muraqib over MCP on stdio.
 * stdout carries the protocol, so every message for a person goes to stderr.
 */
import { startServer } from "./server.js";

// Windows looks for a program in the child's working folder first. That folder is the audited project here, and the
// core runs `git` in it, so a file planted there would run without this.
process.env.NoDefaultCurrentDirectoryInExePath = "1";

console.log = console.info = console.debug = console.error;

try {
  startServer(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
