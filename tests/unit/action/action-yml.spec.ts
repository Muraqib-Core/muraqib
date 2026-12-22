import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "muraqib-action-"));
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    // A fake npx: records its arguments, writes the --output file, exits with FAKE_NPX_EXIT.
    writeFileSync(
      path.join(bin, "npx"),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_NPX_ARGS"\nwhile [ $# -gt 0 ]; do case "$1" in --output=*) echo "# Scorecard" > "${1#--output=}";; esac; shift; done\nexit "${FAKE_NPX_EXIT:-0}"\n',
    );
    chmodSync(path.join(bin, "npx"), 0o755);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function run(inputs: Readonly<Record<string, string>>, npxExit = 0) {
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
      FAKE_NPX_ARGS: path.join(dir, "args"),
      FAKE_NPX_EXIT: String(npxExit),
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
    // stdin is a socket), which on the Intel macOS runner put the real npx ahead of the fake one.
    const result = spawnSync("bash", ["--noprofile", "--norc", "-c", script], { env, encoding: "utf8" });
    let args: string[];
    try {
      args = readFileSync(path.join(dir, "args"), "utf8").split("\n").filter(Boolean);
    } catch {
      args = [];
    }
    return { status: result.status, stderr: result.stderr, args, output: readFileSync(out, "utf8"), summary: readFileSync(summary, "utf8") };
  }

  itPosix("runs this package's version by default and writes the scorecard to the summary", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version: string };
    const result = run({});
    expect(result.status, result.stderr).toBe(0);
    expect(result.args).toContain(`@muraqib/core@${pkg.version}`);
    expect(result.args).toContain("--fail-on=error");
    expect(result.args).toContain("--report");
    expect(result.summary).toContain("# Scorecard");
    expect(result.output).toContain("exit-code=0");
  });

  itPosix("maps the inputs to CLI flags", () => {
    const result = run({ INPUT_FAIL_ON: "warning", INPUT_ENVIRONMENT: "prod", INPUT_OSV: "true", INPUT_DOCKER: "true", INPUT_PATH: "app", INPUT_REPORT: "false", INPUT_VERSION: "1.2.3" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.args).toEqual(expect.arrayContaining(["@muraqib/core@1.2.3", "--fail-on=warning", "--env=prod", "--osv", "--docker", "--project=app"]));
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
    expect(result.args).toContain('--project=$(touch pwned); "x');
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
    expect(result.args).toEqual([]);
    expect(result.output).toContain("exit-code=2");
  });
});
