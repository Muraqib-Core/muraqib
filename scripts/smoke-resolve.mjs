// Real-run smoke test of `muraqib resolve`: the built CLI, a real npm and a real pipe, with no external network.
// A local HTTP server is both the npm registry of the fixture and the OSV API, so the result does not change over time.
// The fixture folder has a space in its name. On Windows the report must be pure ASCII without any environment variable.
// Usage: node scripts/smoke-resolve.mjs   (after `npm run build`)
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath, URL } from "node:url";

const DEP = "muraqib-smoke-dep";
const VULNERABLE = "1.0.0";
const FIXED = "1.0.1";
const TIMEOUT_MS = 240_000;
const PROMPT = "Apply this resolution?";

const cli = fileURLToPath(new URL("../bin/muraqib.js", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "muraqib-smoke-"));
const project = join(root, "project with space");
const cache = join(root, "npm cache");
const windows = process.platform === "win32";

/** npm is npm.cmd on Windows, which only a shell can start; the arguments here are fixed. */
function npm(args, cwd, env) {
  execFileSync(windows ? `npm.cmd ${args}` : "npm", windows ? [] : args.split(" "), { cwd, env, shell: windows, stdio: "pipe" });
}

/** A package tarball made by npm itself, so no archive is committed to the repository. */
function pack(version, env) {
  const source = join(root, `dep-${version}`);
  mkdirSync(source);
  writeFileSync(join(source, "package.json"), JSON.stringify({ name: DEP, version }));
  npm("pack", source, env);
  return readFileSync(join(source, `${DEP}-${version}.tgz`));
}

function fail(message, output) {
  console.error(`smoke-resolve: ${message}\n----- output -----\n${output}`);
  process.exitCode = 1;
}

const tarballs = new Map();
let queries = 0;
const server = createServer((request, response) => {
  const url = request.url ?? "";
  const base = `http://127.0.0.1:${server.address().port}`;
  const reply = (body) => response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  if (request.method === "POST" && url === "/v1/query") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      queries += 1;
      const vulnerable = JSON.parse(body).version === VULNERABLE;
      const affected = [{ ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: FIXED }] }] }];
      reply(vulnerable ? { vulns: [{ id: "GHSA-smoke", summary: "Smoke advisory", affected }] } : {});
    });
    return;
  }
  const tarball = tarballs.get(url);
  if (tarball !== undefined) return reply(tarball);
  if (url === `/${DEP}`) {
    const versions = Object.fromEntries([VULNERABLE, FIXED].map((version) => {
      const path = `/${DEP}/-/${DEP}-${version}.tgz`;
      const integrity = `sha512-${createHash("sha512").update(tarballs.get(path)).digest("base64")}`;
      return [version, { name: DEP, version, dist: { tarball: `${base}${path}`, integrity } }];
    }));
    return reply({ name: DEP, "dist-tags": { latest: FIXED }, versions });
  }
  response.statusCode = 404;
  reply({ error: "not found" });
});

/** `resolve` only asks in a terminal, so the piped child is told that its stdin is one. */
const AS_TERMINAL = "data:text/javascript,process.stdin.isTTY=true;process.stdin.setRawMode=()=>process.stdin;";

/** Runs `muraqib resolve` through pipes and answers its approval prompt once it is shown. */
function resolve(env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ["--import", AS_TERMINAL, cli, "resolve"], { cwd: project, env, stdio: ["pipe", "pipe", "pipe"] });
    const chunks = [];
    let answered = false;
    const onData = (chunk) => {
      chunks.push(chunk);
      if (answered || !Buffer.concat(chunks).toString("utf8").includes(PROMPT)) return;
      answered = true;
      // The prompt starts on "No": "k" moves up to "Yes" (the same as the up arrow), Enter accepts.
      child.stdin.write("k");
      setTimeout(() => child.stdin.end("\r"), 200);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, bytes: Buffer.concat(chunks) });
    });
  });
}

async function main() {
  mkdirSync(project);
  await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
  const registry = `http://127.0.0.1:${server.address().port}`;
  const env = {
    ...process.env,
    OSV_API_URL: `${registry}/v1/query`,
    npm_config_registry: registry,
    npm_config_cache: cache,
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
    // The local registry must not be reached through a corporate proxy.
    npm_config_noproxy: "127.0.0.1",
    NO_PROXY: "127.0.0.1",
  };
  // Windows must choose ASCII by itself; elsewhere the variable forces the same conversion.
  if (windows) delete env.MURAQIB_ASCII;
  else env.MURAQIB_ASCII = "1";

  for (const version of [VULNERABLE, FIXED]) tarballs.set(`/${DEP}/-/${DEP}-${version}.tgz`, pack(version, env));
  const check = `if (require("${DEP}/package.json").version !== "${FIXED}") process.exit(1); require("fs").writeFileSync("tests-ran", "");`;
  writeFileSync(join(project, "check.js"), check);
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "smoke-app", version: "1.0.0", private: true, scripts: { test: "node check.js" }, dependencies: { [DEP]: VULNERABLE } }, null, 2));

  const { code, bytes } = await resolve(env);
  const output = bytes.toString("utf8");
  console.log(output);

  const read = (file) => {
    try {
      return readFileSync(join(project, file), "utf8");
    } catch {
      return undefined;
    }
  };
  if (code !== 0) return fail(`exit code ${code}`, output);
  if (!output.includes("Resolution completed successfully.")) return fail("the resolution did not complete", output);
  if (!output.includes("Tests: passed")) return fail("the fixture's tests did not run through npm", output);
  if (read("tests-ran") === undefined) return fail("`npm run test` did not execute check.js", output);
  if (JSON.parse(read("package.json")).dependencies[DEP] !== FIXED) return fail("package.json was not updated", output);
  if (!(read("package-lock.json") ?? "").includes(`${DEP}-${FIXED}.tgz`)) return fail("the lockfile does not name the fixed version", output);
  if (queries < 2) return fail("the OSV server was not queried before and after", output);
  const bad = bytes.findIndex((byte) => byte > 0x7f);
  if (bad !== -1) return fail(`non-ASCII byte in piped output: ${JSON.stringify(bytes.subarray(Math.max(0, bad - 40), bad + 40).toString("utf8"))}`, output);
  console.log("smoke-resolve: ok");
}

try {
  await main();
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
