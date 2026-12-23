// The reading end of a real pipe: `muraqib ... | node scripts/check-ascii-pipe.mjs`.
// Fails on empty input or ANSI escape codes, and on Windows (or with MURAQIB_ASCII=1) on any non-ASCII byte.
import { Buffer } from "node:buffer";
import console from "node:console";
import process from "node:process";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const bytes = Buffer.concat(chunks);

function fail(message) {
  console.error(`check-ascii-pipe: ${message}`);
  process.exitCode = 1;
}

if (bytes.length === 0) fail("nothing arrived through the pipe");
if (bytes.includes(0x1b)) fail("ANSI escape codes in piped output");
if (process.platform === "win32" || process.env.MURAQIB_ASCII === "1") {
  const bad = bytes.findIndex((byte) => byte > 0x7f);
  if (bad !== -1) fail(`non-ASCII byte: ${JSON.stringify(bytes.subarray(Math.max(0, bad - 40), bad + 40).toString("utf8"))}`);
}
console.log(`check-ascii-pipe: ${bytes.length} bytes read`);
