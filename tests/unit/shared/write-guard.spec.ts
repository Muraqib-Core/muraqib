import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { runPrDescriptionCli } from "../../../src/agent-v2/pr-description-cli.js";
import { installHooks, uninstallHooks } from "../../../src/hooks/install.js";
import { buildBaseline, writeBaseline } from "../../../src/orchestrator/baseline.js";
import { ResolutionApplier } from "../../../src/scan/core/resolution/resolution-applier.js";
import { assertWriteStaysInside } from "../../../src/shared/fs-safe.js";
import { git, initRepo, isolateGit, write } from "../hooks/git-fixture.js";
import { canSymlink } from "../symlink-support.js";

let project = "";
let outside = "";

beforeEach(() => {
  project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-project-")));
  outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-outside-")));
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

/** A link inside the project to a file or folder outside it. */
function plant(link: string, target: string, type: "file" | "dir" = "file"): string {
  const full = path.join(project, link);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.symlinkSync(target, full, type);
  return full;
}

describe.skipIf(!canSymlink)("assertWriteStaysInside", () => {
  test("refuses a file link, a dangling link and a linked folder that leave the project", () => {
    write(outside, "victim", "ORIGINAL");
    const file = plant("report.html", path.join(outside, "victim"));
    const dangling = plant("new.json", path.join(outside, "not-there-yet"));
    plant("reports", outside, "dir");
    for (const target of [file, dangling, path.join(project, "reports", "a", "b.json")]) {
      expect(() => assertWriteStaysInside(project, target), target).toThrow(/outside the project/);
    }
  });

  test("allows ordinary files, links that stay inside, and paths the user chose outside", () => {
    write(project, "real.json", "{}");
    const inside = plant("alias.json", path.join(project, "real.json"));
    for (const target of [path.join(project, "real.json"), path.join(project, "new", "file.json"), inside, path.join(outside, "report.html")]) {
      expect(() => assertWriteStaysInside(project, target), target).not.toThrow();
    }
  });

  test("holds when the project folder is itself reached through a link", () => {
    const alias = path.join(outside, "alias");
    fs.symlinkSync(project, alias, "dir");
    const escaping = plant("escape", path.join(outside, "victim"));
    expect(() => assertWriteStaysInside(alias, path.join(alias, "ok.json"))).not.toThrow();
    expect(() => assertWriteStaysInside(alias, escaping)).toThrow(/outside the project/);
  });
});

describe.skipIf(!canSymlink)("writers refuse a planted link", () => {
  test("writeBaseline leaves the target alone", () => {
    write(outside, "victim", "ORIGINAL");
    const file = plant(".muraqib-baseline.json", path.join(outside, "victim"));
    expect(() => writeBaseline(project, file, buildBaseline(project, []))).toThrow(/outside the project/);
    expect(fs.readFileSync(path.join(outside, "victim"), "utf8")).toBe("ORIGINAL");
  });

  test("resolve does not rewrite a linked package.json", async () => {
    write(outside, "package.json", "{}");
    plant("package.json", path.join(outside, "package.json"));
    const applier = new ResolutionApplier({ projectPath: project, packageManager: "npm" } as ConstructorParameters<typeof ResolutionApplier>[0]);
    await expect(applier.apply({ changes: [] } as unknown as Parameters<ResolutionApplier["apply"]>[0], "approved")).resolves.toMatchObject({ applied: false, status: "failed", message: expect.stringMatching(/outside the project/) });
    expect(fs.readFileSync(path.join(outside, "package.json"), "utf8")).toBe("{}");
  });

  test("hook install and uninstall leave a linked hook alone", () => {
    const restore = isolateGit();
    const repo = initRepo();
    try {
      git(repo, "config", "core.hooksPath", ".husky");
      write(outside, "victim", "#!/bin/sh\necho hi\n");
      fs.mkdirSync(path.join(repo, ".husky"));
      fs.symlinkSync(path.join(outside, "victim"), path.join(repo, ".husky", "pre-commit"));
      expect(installHooks(repo).outcomes[0]?.action).toBe("skipped");
      expect(fs.readFileSync(path.join(outside, "victim"), "utf8")).toBe("#!/bin/sh\necho hi\n");

      const block = "#!/bin/sh\n# >>> muraqib pre-commit >>>\n# <<< muraqib pre-commit <<<\necho hi\n";
      fs.writeFileSync(path.join(outside, "victim"), block);
      expect(uninstallHooks(repo).outcomes[0]?.action).toBe("skipped");
      expect(fs.readFileSync(path.join(outside, "victim"), "utf8")).toBe(block);
    } finally {
      restore();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!canSymlink)("the command line refuses a planted link", () => {
  test.each([
    ["muraqib --output", ["src/cli/index.ts", "audit", "--no-interactive", "--output", "report.txt"], "report.txt"],
    ["muraqib --update-baseline", ["src/cli/index.ts", "audit", "--no-interactive", "--update-baseline"], ".muraqib-baseline.json"],
  ])("%s", (_name, [entry = "", ...args], link) => {
    write(project, "package.json", '{"name":"p","version":"1.0.0"}');
    write(outside, "victim", "ORIGINAL");
    plant(link, path.join(outside, "victim"));
    const rest = args.map((arg) => (arg === link ? path.join(project, link) : arg));
    const run = spawnSync(process.execPath, ["--import", "tsx", path.resolve(entry), ...rest, "--project", project], { encoding: "utf8" });
    expect(run.stderr).toMatch(/outside the project/);
    expect(run.status).not.toBe(0);
    expect(fs.readFileSync(path.join(outside, "victim"), "utf8")).toBe("ORIGINAL");
  }, 60_000);
});

describe.skipIf(!canSymlink)("muraqib --output into a linked folder", () => {
  test("creates nothing outside the project", () => {
    write(project, "package.json", '{"name":"p","version":"1.0.0"}');
    plant("reports", outside, "dir");
    const output = path.join(project, "reports", "new", "report.txt");
    const run = spawnSync(process.execPath, ["--import", "tsx", path.resolve("src/cli/index.ts"), "audit", "--no-interactive", "--output", output, "--project", project], { encoding: "utf8" });
    expect(run.stderr).toMatch(/outside the project/);
    expect(fs.existsSync(path.join(outside, "new"))).toBe(false);
  }, 60_000);
});

describe.skipIf(!canSymlink)("muraqib-agent refuses a planted link", () => {
  test("pr-description --out", async () => {
    write(project, "package.json", '{"name":"p","version":"1.0.0"}');
    write(outside, "victim", "ORIGINAL");
    const out = plant("pr.md", path.join(outside, "victim"));
    await expect(runPrDescriptionCli(["--no-test-gate", "--project", project, "--out", out])).rejects.toThrow(/outside the project/);
    expect(fs.readFileSync(path.join(outside, "victim"), "utf8")).toBe("ORIGINAL");
  }, 60_000);
});
