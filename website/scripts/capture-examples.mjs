#!/usr/bin/env node
/* global process, console */
/**
 * Writes src/content/real-examples.ts: the short examples of the guide pages, cut from real Muraqib runs.
 *
 * Usage: node scripts/capture-examples.mjs <muraqib.js>
 *   <muraqib.js> is the CLI of the published package: `npm i @muraqib/core@<version>` in an empty folder, then
 *   node_modules/@muraqib/core/bin/muraqib.js. `muraqib resolve` asks OSV, so this needs network access.
 *
 * Each example runs on a small project written to a temporary folder (or a copy of examples/demo-app). An excerpt is
 * a run of consecutive lines; only the temporary path is replaced by "~", and colours and the spinner are removed.
 * The run stops when an exit code or an excerpt is not the expected one.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

const cli = process.argv[2] && resolve(process.argv[2]);
if (!cli) {
  console.error("Usage: node scripts/capture-examples.mjs <muraqib.js>");
  process.exit(2);
}

const base = realpathSync(mkdtempSync(join(tmpdir(), "muraqib-examples-")));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const clean = { private: true, engines: { node: ">=20" }, scripts: { test: "vitest run" }, license: "MIT", description: "Example" };
const oldNode = json({ ...clean, engines: { node: ">=14" } });
const typescript = (range) => json({ ...clean, devDependencies: { typescript: range } });
const tsconfig = (compilerOptions, rest = {}) => json({ compilerOptions, ...rest });

/** Writes a project; every one is its own git repository with a .gitignore. */
function project(name, files) {
  for (const [file, content] of Object.entries({ ".gitignore": "node_modules\n", ...files })) {
    const target = join(base, name, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  execFileSync("git", ["init", "-q"], { cwd: join(base, name) });
}

/** Runs the command as shown on the site and returns its lines; stderr comes first. */
function run(name, command, expectedExit, env = {}) {
  const childEnv = { ...process.env, ...env };
  if (!("CI" in env)) delete childEnv.CI;
  const args = command.split(" ").slice(1);
  const done = spawnSync(process.execPath, [cli, ...args], { cwd: join(base, name), env: childEnv, encoding: "utf8", timeout: 60_000 });
  const text = stripVTControlCharacters(`${done.stderr}${done.stdout}`).split(base).join("~");
  if (done.status !== expectedExit) throw new Error(`${command} in ${name}: exit ${done.status}, expected ${expectedExit}\n${text}`);
  return text.split("\n").map((line) => line.trimEnd());
}

/** The lines from the first match of `from` to the next match of `to` (default: that one line). */
function excerpt(lines, from, to) {
  const start = lines.findIndex((line) => from.test(line));
  const length = to === undefined ? 0 : lines.slice(start).findIndex((line) => to.test(line));
  if (start < 0 || length < 0) throw new Error(`No excerpt ${from} .. ${to} in:\n${lines.join("\n")}`);
  return lines.slice(start, start + length + 1).join("\n");
}

const examples = {};
function example(id, name, command, exitCode, cut, env) {
  examples[id] = { command, output: cut(run(name, command, exitCode, env)), exitCode };
}

try {
  const version = run("", "muraqib --version", 0)[0].replace(/^.* v/, "");

  const help = run("", "muraqib --help", 0);
  const options = help.slice(help.indexOf("OPTIONS:") + 1, help.indexOf("EXAMPLES:")).filter((line) => line.trim() !== "");
  const helpOptions = options.map((line) => line.trim().split(/\s{2,}|(?<=>) /)[0]);

  project("split", { "backend/package.json": oldNode, "frontend/package.json": typescript("^5.9.0"), "frontend/tsconfig.json": tsconfig({ strict: true, noImplicitAny: false }) });
  example("splitApps", "split", "muraqib audit", 1, (lines) => excerpt(lines, /Apps found/));
  example("splitFindings", "split", "muraqib audit --quiet", 1, (lines) => lines.join("\n").trimEnd());

  project("monorepo", {
    "package.json": json({ ...clean, workspaces: ["packages/*"], devDependencies: { typescript: "^5.9.0" } }),
    "tsconfig.json": tsconfig({ strict: true }),
    "packages/a/package.json": json({ ...clean, engines: { node: ">=14" }, devDependencies: { typescript: "^5.9.0" } }),
    "packages/a/src/index.ts": 'console.log("a");\n',
    "packages/b/package.json": json(clean),
  });
  example("monorepoNotice", "monorepo", "muraqib audit", 0, (lines) => excerpt(lines, /not checked by/));
  example("monorepoPackage", "monorepo", "muraqib audit -p packages/a --modules compatibility --quiet", 1, (lines) => lines.join("\n").trimEnd());
  // Backs the sentence on the site: a full audit of one package asks for files that are at the root.
  const full = run("monorepo", "muraqib audit -p packages/a", 1);
  excerpt(full, /\[error\] Configuration Issue: tsconfig\.json/);
  excerpt(full, /\[warning\] Configuration Issue: \.gitignore/);

  const config = "muraqib audit --modules config";
  const finding = (pattern) => (lines) => excerpt(lines, pattern, /→/);
  project("ts5", { "package.json": typescript("^5.9.0"), "tsconfig.json": tsconfig({ target: "es2022" }) });
  example("strictMissing", "ts5", config, 0, finding(/strict/));
  project("ts6", { "package.json": typescript("^6.0.0"), "tsconfig.json": tsconfig({ target: "es2022" }) });
  example("strictTs6", "ts6", config, 0, (lines) => excerpt(lines, /Total Issues/));
  project("ts6off", { "package.json": typescript("^6.0.0"), "tsconfig.json": tsconfig({ strict: false }) });
  finding(/tsconfig\.json › strict/)(run("ts6off", config, 0));
  project("any", { "package.json": typescript("^6.0.0"), "tsconfig.json": tsconfig({ noImplicitAny: false }) });
  example("noImplicitAny", "any", config, 1, finding(/noImplicitAny/));
  project("vite", {
    "package.json": typescript("^6.0.0"),
    "tsconfig.json": json({ files: [], references: [{ path: "./tsconfig.app.json" }] }),
    "tsconfig.app.json": tsconfig({ noImplicitAny: false }, { include: ["src"] }),
  });
  example("noImplicitAnyReferenced", "vite", config, 0, finding(/noImplicitAny/));

  const demo = resolve(import.meta.dirname, "../../examples/demo-app");
  cpSync(demo, join(base, "demo-app"), { recursive: true });
  example("jsonSummary", "demo-app", "muraqib audit --json", 1, (lines) => excerpt(lines, /"summary"/, /\}/));
  // In 1.11.0 `resolve` says "Clean Dependencies" when the OSV lookup fails, so the run is repeated until OSV answers.
  let plan = [];
  for (let attempt = 0; attempt < 5 && !plan.some((line) => line.startsWith("Resolution Candidate")); attempt++) plan = run("demo-app", "muraqib resolve", 0);
  const resolved = (from, to) => ({ command: "muraqib resolve", output: excerpt(plan, from, to), exitCode: 0 });
  examples.resolvePlan = resolved(/^Resolution Candidate/, /^Reason/);
  examples.resolveNoTerminal = resolved(/Not an interactive terminal/, /approve/);

  example("baselineWrite", "demo-app", "muraqib audit --update-baseline", 0, (lines) => excerpt(lines, /Baseline written/));
  const baseline = "muraqib audit --baseline .muraqib-baseline.json";
  example("baselineRun", "demo-app", baseline, 0, (lines) => excerpt(lines, /hidden by the baseline/));
  const server = join(base, "demo-app/src/server.ts");
  const source = readFileSync(server, "utf8").split("\n");
  writeFileSync(server, source.filter((line) => !line.includes("sk-")).join("\n"));
  example("baselinePrune", "demo-app", `${baseline} --prune`, 0, (lines) => excerpt(lines, /Baseline pruned/));
  writeFileSync(join(base, "demo-app/src/new.ts"), 'fetch("https://example.com/new");\n');
  run("demo-app", baseline, 1);

  // Joined here so that no scanner takes this file for one that holds a key.
  const key = ["sk", "live", "51Hq9ZxKp3LmNvRt7WyBcDfGhJ"].join("_");
  project("hide", {
    "package.json": json(clean),
    "legacy/sync.js": 'fetch("https://example.com/sync");\n',
    "src/pay.js": `export const key = "${key}"; // muraqib-ignore-secret\n`,
    ".muraqibignore": "legacy/\n",
  });
  example("ignoreFile", "hide", "muraqib audit", 0, (lines) => excerpt(lines, /hidden by \.muraqibignore/));
  example("suppressedSecret", "hide", "muraqib audit", 0, (lines) => excerpt(lines, /Suppressed secret/, /pay\.js/));
  example("suppressedSecretCi", "hide", "muraqib audit --quiet", 1, (lines) => excerpt(lines, /\[critical\]/), { CI: "true" });
  excerpt(run("hide", "muraqib audit --no-ignore", 1), /Async Pattern Issue.*legacy/);

  const out = `/**
 * Excerpts of real Muraqib runs for the guide pages. Generated by scripts/capture-examples.mjs; do not edit by hand.
 * Source: @muraqib/core ${version}. That script holds the example projects and says what was cut.
 */

export interface RealExample {
  readonly command: string;
  readonly output: string;
  readonly exitCode: number;
}

export const EXAMPLES = ${JSON.stringify(examples, null, 2)} as const satisfies Readonly<Record<string, RealExample>>;

/** Every option \`muraqib --help\` lists, in its order. */
export const HELP_OPTIONS = ${JSON.stringify(helpOptions, null, 2)} as const;
`;
  const target = resolve(import.meta.dirname, "../src/content/real-examples.ts");
  writeFileSync(target, out);
  console.log(`Wrote ${target}`);
} finally {
  rmSync(base, { recursive: true, force: true });
}
