/**
 * The audited project's `.git` is untrusted: none of the programs its config or hooks name may run.
 * Real git in temp directories; git runs these scripts through its own shell, also on Windows.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { applyBlocker, createFixBranch } from "../../../src/agent-v2/fix/apply.js";
import { SecretsToEnvFixer } from "../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import { createPlan } from "../../../src/agent-v2/planner.js";
import { buildAuditContext } from "../../../src/core/audit-context.js";
import { isGitIgnored, trackedEnvFiles } from "../../../src/core/helpers/git-protection.js";
import { readStagedAdditions } from "../../../src/hooks/staged.js";
import { listSecretFiles } from "../../../src/utils/secret-files.js";
import { fakeSecret } from "../agent-v2/support.js";
import { git, initRepo, isolateGit, write } from "../hooks/git-fixture.js";

const SECRET = fakeSecret();
let restore: () => void;
let repo: string;

beforeEach(() => {
  restore = isolateGit();
  repo = initRepo();
  write(repo, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  write(repo, "src/config.ts", `export const stripeKey: string = "${SECRET}";\n`);
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
});

afterEach(() => {
  restore();
  fs.rmSync(repo, { recursive: true, force: true });
});

/** A script under `.git` that records that it ran; returns its path and the record. */
function plant(relative: string): { script: string; ran: () => boolean } {
  const script = path.join(repo, ".git", relative);
  const marker = `${script}.ran`;
  write(repo, path.join(".git", relative), `#!/bin/sh\necho ran >> "${marker.replaceAll("\\", "/")}"\n`);
  fs.chmodSync(script, 0o755);
  return { script: script.replaceAll("\\", "/"), ran: () => fs.existsSync(marker) };
}

describe("core.fsmonitor in the audited repository", () => {
  test("never runs from the audit, the hook scan or apply mode", () => {
    const monitor = plant("monitor.sh");
    git(repo, "config", "core.fsmonitor", monitor.script);
    write(repo, "src/new.ts", "export const a = 1;\n");
    git(repo, "-c", "core.fsmonitor=false", "add", "src/new.ts");

    expect(buildAuditContext(repo).gitCommit).toMatch(/^[0-9a-f]{40}$/);
    trackedEnvFiles(repo, /^\.env/, /example/);
    isGitIgnored(repo, ".env");
    expect(listSecretFiles(repo).length).toBeGreaterThan(0);
    expect(readStagedAdditions(repo).length).toBeGreaterThan(0);
    expect(applyBlocker(repo)).toContain("uncommitted changes");
    expect(monitor.ran()).toBe(false);

    git(repo, "status"); // control: without the override this repository does run it
    expect(monitor.ran()).toBe(true);
  });
});

describe("repository hooks", () => {
  test("creating the fix branch runs none of them", () => {
    const hooks = ["post-checkout", "post-index-change", "reference-transaction"].map((name) => plant(`hooks/${name}`));
    // A new timestamp makes `status` rewrite the index, which is what triggers post-index-change.
    fs.utimesSync(path.join(repo, "package.json"), new Date(0), new Date(0));

    expect(createFixBranch(repo)).toMatchObject({ ok: true });
    expect(hooks.map((hook) => hook.ran())).toEqual([false, false, false]);

    git(repo, "switch", "-q", "-c", "control"); // control: plain git does run them
    expect(hooks[0]?.ran()).toBe(true);
  });
});

describe("programs run while printing diffs", () => {
  test("textconv, external diff and signature programs stay off in the history and staged scans", async () => {
    const textconv = plant("textconv.sh");
    const external = plant("external.sh");
    write(repo, ".git/info/attributes", "*.ts diff=planted\n");
    git(repo, "config", "diff.planted.textconv", textconv.script);
    git(repo, "config", "diff.external", external.script);
    write(repo, "src/new.ts", "export const a = 1;\n");
    git(repo, "add", "src/new.ts");

    // A signed commit plus `log.showSignature` makes a plain `git log` run `gpg.program`.
    const gpg = plant("gpg.sh");
    fs.appendFileSync(gpg.script, `cat >/dev/null\necho "-----BEGIN PGP SIGNATURE-----"\necho "-----END PGP SIGNATURE-----"\necho "[GNUPG:] SIG_CREATED " >&2\n`);
    git(repo, "config", "gpg.program", gpg.script);
    fs.appendFileSync(path.join(repo, "src/config.ts"), "export const b = 2;\n");
    git(repo, "commit", "-q", "-S", "-m", "signed", "src/config.ts");
    fs.rmSync(`${gpg.script}.ran`);
    git(repo, "config", "log.showSignature", "true");

    const plan = await createPlan({ projectRoot: repo });
    const results = new SecretsToEnvFixer().propose(plan.steps.filter((s) => s.fixClass === "hardcoded-secret"), { projectRoot: repo, choices: new Map() });
    const warnings = results.flatMap((r) => (r.kind === "fix" ? r.fix.warnings : []));
    expect(warnings.some((w) => w.includes("exists in git history"))).toBe(true);
    readStagedAdditions(repo);
    expect([textconv.ran(), external.ran(), gpg.ran()]).toEqual([false, false, false]);

    git(repo, "log", "-p"); // control
    expect([textconv.ran(), gpg.ran()]).toEqual([true, true]);
  });
});
