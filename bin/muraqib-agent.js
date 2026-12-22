#!/usr/bin/env node
import { assertSupportedNode } from "./node-guard.js";

if (assertSupportedNode()) import("../dist/agent-v2/cli.js")
  .then(({ runAgentCli }) => runAgentCli(process.argv.slice(2)))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error("Fatal error:", error);
    process.exitCode = 1;
  });
