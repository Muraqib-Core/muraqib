#!/usr/bin/env node
import { assertSupportedNode, warnEndOfLifeNode } from "./node-guard.js";

if (assertSupportedNode()) {
  warnEndOfLifeNode();
  import("../dist/agent-v2/cli.js")
    .then(({ runAgentCli }) => runAgentCli(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      // A refused write is a fact about the project, not a crash: print the sentence without a stack trace.
      if (error?.message?.startsWith("Not written: ")) console.error(`❌ Error: ${JSON.stringify(error.message).slice(1, -1)}`);
      else console.error("Fatal error:", error);
      process.exitCode = 1;
    });
}
