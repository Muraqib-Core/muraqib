import { mkdtempSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  test("refuses unknown command-line arguments", () => {
    expect(() => projectRoot(["--url", "x"])).toThrow(/Usage/);
  });
});
