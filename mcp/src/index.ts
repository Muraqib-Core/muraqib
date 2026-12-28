#!/usr/bin/env node
/**
 * `muraqib-mcp [--project <dir>]`: serves Muraqib over MCP on stdio.
 * stdout carries the protocol, so every message for a person goes to stderr.
 */
import { startServer } from "./server.js";

console.log = console.info = console.debug = console.error;

try {
  startServer(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
