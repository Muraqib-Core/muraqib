import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = path.resolve(import.meta.dirname, "../../..");

interface ActionStep {
  readonly id?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
}
interface ActionFile {
  readonly name: string;
  readonly description: string;
  readonly branding: { readonly icon: string; readonly color: string };
  readonly inputs: Readonly<Record<string, { readonly description?: string; readonly default?: string }>>;
  readonly outputs: Readonly<Record<string, { readonly description?: string; readonly value?: string }>>;
  readonly runs: { readonly using: string; readonly steps: readonly ActionStep[] };
}

const action = parse(readFileSync(path.join(root, "action.yml"), "utf8")) as ActionFile;
const auditStep = action.runs.steps.find((step) => step.id === "audit");
const script = auditStep?.run ?? "";
const itPosix = process.platform === "win32" ? it.skip : it;

describe("action.yml", () => {
  it("is a composite action ready for the Marketplace", () => {
    expect(action.runs.using).toBe("composite");
    expect(action.name.length).toBeGreaterThan(0);
    expect(action.description.length).toBeGreaterThan(0);
    expect(action.branding.icon).toBeTruthy();
    expect(action.branding.color).toBeTruthy();
  });

  it("describes every input and output", () => {
    for (const [name, input] of Object.entries(action.inputs)) {
      expect(input.description, `input ${name}`).toBeTruthy();
      expect(input.default, `input ${name} default`).toBeDefined();
    }
    for (const [name, output] of Object.entries(action.outputs)) {
      expect(output.description, `output ${name}`).toBeTruthy();
    }
  });

  it("pins every third-party action to a full commit SHA", () => {
    for (const step of action.runs.steps) {
      if (step.uses) expect(step.uses).toMatch(/@[0-9a-f]{40}\b/);
    }
  });

  it("never interpolates expressions inside the shell script", () => {
    expect(script).not.toContain("${{");
  });

  it("passes every input to the script through env", () => {
    const env = auditStep?.env ?? {};
    for (const name of Object.keys(action.inputs)) {
      if (name === "node-version") continue;
      expect(Object.values(env), `input ${name}`).toContain(`\${{ inputs.${name} }}`);
    }
  });
});

describe("action.yml script", () => {
  let dir: string;
  let workspace: string;

  // The fake installed CLI: records its arguments, writes the --output file, exits with FAKE_CLI_EXIT.
  const fakeCli = [
    'const fs = require("node:fs");',
    "const args = process.argv.slice(2);",
    'fs.writeFileSync(process.env.FAKE_CLI_ARGS, args.join("\\n"));',
    'for (const arg of args) if (arg.startsWith("--output=")) fs.writeFileSync(arg.slice(9), "# Scorecard\\n");',
    "process.exit(Number(process.env.FAKE_CLI_EXIT));",
  ].join("\n");

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(path.join(tmpdir(), "muraqib-action-")));
    workspace = path.join(dir, "workspace");
    const bin = path.join(dir, "bin");
    mkdirSync(workspace);
    mkdirSync(bin);
    writeFileSync(path.join(dir, "fake-cli.js"), fakeCli);
    // A fake npm: records where it ran and with what, then "installs" the fake CLI under --prefix.
    writeFileSync(
      path.join(bin, "npm"),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_NPM_ARGS"\npwd -P > "$FAKE_NPM_CWD"\n[ "$FAKE_NPM_EXIT" = 0 ] || exit "$FAKE_NPM_EXIT"\nmkdir -p "$3/node_modules/@muraqib/core/bin"\ncp "$FAKE_CLI" "$3/node_modules/@muraqib/core/bin/muraqib.js"\n',
    );
    chmodSync(path.join(bin, "npm"), 0o755);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function read(file: string): string[] {
    const full = path.join(dir, file);
    return existsSync(full) ? readFileSync(full, "utf8").split("\n").filter(Boolean) : [];
  }

  function run(inputs: Readonly<Record<string, string>>, cliExit = 0, npmExit = 0) {
    const out = path.join(dir, "output");
    const summary = path.join(dir, "summary");
    writeFileSync(out, "");
    writeFileSync(summary, "");
    const env: Record<string, string> = {
      PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env["PATH"] ?? ""}`,
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: summary,
      RUNNER_TEMP: dir,
      ACTION_PATH: root,
      FAKE_CLI: path.join(dir, "fake-cli.js"),
      FAKE_CLI_ARGS: path.join(dir, "args"),
      FAKE_CLI_EXIT: String(cliExit),
      FAKE_NPM_ARGS: path.join(dir, "npm-args"),
      FAKE_NPM_CWD: path.join(dir, "npm-cwd"),
      FAKE_NPM_EXIT: String(npmExit),
      INPUT_PATH: ".",
      INPUT_FAIL_ON: "error",
      INPUT_ENVIRONMENT: "",
      INPUT_OSV: "false",
      INPUT_DOCKER: "false",
      INPUT_REPORT: "true",
      INPUT_VERSION: "",
      ...inputs,
    };
    // Same startup flags as a GitHub `shell: bash` step. Without them bash may read the user's rc files (it does when
    // stdin is a socket), which on the Intel macOS runner put the real npx ahead of the fake one (the same applies to npm).
    const result = spawnSync("bash", ["--noprofile", "--norc", "-c", script], { cwd: workspace, env, encoding: "utf8" });
    return {
      status: result.status,
      stderr: result.stderr,
      args: read("args"),
      npmArgs: read("npm-args"),
      npmCwd: read("npm-cwd")[0] ?? "",
      output: readFileSync(out, "utf8"),
      summary: readFileSync(summary, "utf8"),
    };
  }

  itPosix("runs this package's version by default and writes the scorecard to the summary", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version: string };
    const result = run({});
    expect(result.status, result.stderr).toBe(0);
    expect(result.npmArgs).toContain(`@muraqib/core@${pkg.version}`);
    expect(result.args).toContain("--fail-on=error");
    expect(result.args).toContain("--report");
    expect(result.summary).toContain("# Scorecard");
    expect(result.output).toContain("exit-code=0");
  });

  itPosix("maps the inputs to CLI flags", () => {
    const result = run({ INPUT_FAIL_ON: "warning", INPUT_ENVIRONMENT: "prod", INPUT_OSV: "true", INPUT_DOCKER: "true", INPUT_PATH: "app", INPUT_REPORT: "false", INPUT_VERSION: "1.2.3" });
    expect(result.npmArgs).toContain("@muraqib/core@1.2.3");
    expect(result.args).toEqual(expect.arrayContaining(["--fail-on=warning", "--env=prod", "--osv", "--docker", `--project=${workspace}/app`]));
    expect(result.args).not.toContain("--report");
    expect(result.summary).toBe("");
  });

  itPosix("fails the step with the CLI exit code and still reports it", () => {
    const result = run({}, 3);
    expect(result.status, result.stderr).toBe(3);
    expect(result.output).toContain("exit-code=3");
    expect(result.summary).toContain("# Scorecard");
  });

  itPosix("keeps a hostile path as one argument and never runs it", () => {
    const result = run({ INPUT_PATH: '$(touch pwned); "x' });
    expect(result.status, result.stderr).toBe(0);
    expect(result.args).toContain(`--project=${workspace}/$(touch pwned); "x`);
    expect(existsSync(path.join(workspace, "pwned"))).toBe(false);
  });

  itPosix("installs outside the workspace and ignores a planted package and .npmrc", () => {
    const planted = path.join(workspace, "node_modules/@muraqib/core/bin");
    mkdirSync(planted, { recursive: true });
    writeFileSync(path.join(planted, "muraqib.js"), 'require("node:fs").writeFileSync("hijacked", "")');
    writeFileSync(path.join(workspace, ".npmrc"), "@muraqib:registry=http://127.0.0.1:9/\n");
    const result = run({ NODE_PATH: "node_modules", NODE_OPTIONS: "--require ./node_modules/@muraqib/core/bin/muraqib.js" }, 1);
    expect(result.status).toBe(1);
    expect(existsSync(path.join(workspace, "hijacked"))).toBe(false);
    expect(path.relative(workspace, result.npmCwd).startsWith("..")).toBe(true);
    expect(result.npmArgs).toEqual(expect.arrayContaining(["--prefix", result.npmCwd, "--ignore-scripts", "--registry=https://registry.npmjs.org/", "--@muraqib:registry=https://registry.npmjs.org/"]));
    expect(existsSync(result.npmCwd)).toBe(false);
  });

  itPosix("resolves a relative .tgz version against the workspace", () => {
    writeFileSync(path.join(workspace, "core.tgz"), "");
    expect(run({ INPUT_VERSION: "core.tgz" }).npmArgs).toContain(`${workspace}/core.tgz`);
  });

  itPosix("does not run the audit when the install fails", () => {
    const result = run({}, 0, 1);
    expect(result.status).toBe(1);
    expect(result.args).toEqual([]);
    expect(result.output).toContain("exit-code=1");
  });

  itPosix.each([
    ["INPUT_FAIL_ON", "all"],
    ["INPUT_ENVIRONMENT", "dev"],
    ["INPUT_OSV", "yes"],
    ["INPUT_REPORT", "1"],
    ["INPUT_VERSION", "latest"],
    ["INPUT_VERSION", "1.2.3; rm -rf /"],
  ])("rejects an invalid %s (%s) before running anything", (name, value) => {
    const result = run({ [name]: value });
    expect(result.status).toBe(2);
    expect(result.npmArgs).toEqual([]);
    expect(result.args).toEqual([]);
    expect(result.output).toContain("exit-code=2");
  });
});
