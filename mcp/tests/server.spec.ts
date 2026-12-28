import { spawnSync } from "node:child_process";
import { mkdtempSync, symlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { insideRoot, projectRoot } from "../src/project.js";
import { connect } from "./client.js";

describe("server", () => {
  test("runs muraqib_context and rejects unknown arguments", async () => {
    const client = connect(process.cwd());
    const context = await client.call("muraqib_context");
    expect(JSON.parse(context.content[0]!.text).name).toBe("muraqib");
    expect((await client.call("muraqib_context", { path: "/" })).isError).toBe(true);
    client.close();
  });
});

describe("project confinement", () => {
  const base = mkdtempSync(join(tmpdir(), "mcp-root-"));
  mkdirSync(join(base, "app", "src"), { recursive: true });
  mkdirSync(join(base, "other"));
  symlinkSync(join(base, "other"), join(base, "app", "escape"), "junction");
  const root = projectRoot(["--project", join(base, "app")]);

  test("accepts folders inside the root", () => {
    expect(insideRoot(root, "src")).toBe(join(root, "src"));
    expect(insideRoot(root, ".")).toBe(root);
  });

  test.each(["..", "../other", "escape", join(base, "other")])("refuses %s", (path) => {
    expect(() => insideRoot(root, path)).toThrow(/Refused/);
  });

  test("uses the working directory without --project", () => {
    expect(projectRoot([])).toBe(projectRoot(["-p", process.cwd()]));
  });

  test.each([[["--url", "x"]], [["--project"]], [["--project", ".", "extra"]]])("refuses the command line %j", (args) => {
    expect(() => projectRoot(args)).toThrow(/Usage/);
  });

  test("refuses a root that is missing or is a file", () => {
    writeFileSync(join(base, "file.txt"), "");
    expect(() => projectRoot(["--project", join(base, "nowhere")])).toThrow(/No such folder/);
    expect(() => projectRoot(["--project", join(base, "file.txt")])).toThrow(/Not a folder/);
  });

  test("exits with 2 and says why on stderr only", () => {
    const server = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    const run = spawnSync(process.execPath, [server, "--project", join(base, "nowhere")], { encoding: "utf8" });
    expect(run).toMatchObject({ status: 2, stdout: "" });
    expect(run.stderr).toMatch(/No such folder/);
  });
});
