// Runs the built server on the current Node and audits this folder. The test runner needs a newer Node than the server.
import { spawnSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const messages = [
  { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1.0.0" } } },
  { method: "notifications/initialized" },
  { id: 2, method: "tools/call", params: { name: "muraqib_audit", arguments: {} } },
];
const run = spawnSync(process.execPath, [at("../dist/index.js"), "--project", at("..")], {
  input: messages.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""),
  encoding: "utf8",
  timeout: 60_000,
});
const reply = run.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((m) => m.id === 2);
if (run.status !== 0 || !reply?.result || reply.result.isError) {
  process.stderr.write(`Smoke test failed (exit ${run.status})\n${run.stdout}\n${run.stderr}\n`);
  process.exit(1);
}
process.stderr.write(`Smoke test passed on Node ${process.version}\n`);
