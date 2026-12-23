import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../../src/cli/index.js";

/** Windows does not allow control characters in file names. */
describe.skipIf(process.platform === "win32")("audit of a file with a newline in its name", () => {
  const name = "a\n::error::injected.ts";
  let root: string;
  let out: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "muraqib-hostile-"));
    out = mkdtempSync(join(tmpdir(), "muraqib-hostile-out-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "package.json"), '{"name":"x","version":"1.0.0"}');
    // Built at run time so this repository holds no token-shaped literal
    writeFileSync(join(root, "src", name), `export const t = "ghp_${"a1B2c3D4e5F6".repeat(3)}";\n`);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  async function audit(...extra: string[]): Promise<string> {
    const lines: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((message: unknown) => void lines.push(String(message)));
    try {
      await runCli(["audit", "--no-interactive", "--project", root, "--modules", "secret", ...extra]);
    } finally {
      log.mockRestore();
    }
    return lines.join("\n");
  }

  it("never prints a line that starts with a workflow command", async () => {
    const text = await audit("--all");
    expect(text).toContain("src/a\\n::error::injected.ts");
    expect(text).not.toMatch(/^\s*::/m);
  });

  it("keeps the Markdown scorecard on one line per finding", async () => {
    const file = join(out, "report.md");
    await audit("--report", "--output", file);
    const markdown = readFileSync(file, "utf8");
    expect(markdown).toContain("`src/a\\n::error::injected.ts:1`");
    expect(markdown).not.toMatch(/^\s*::/m);
  });

  it("keeps the exact path in JSON", async () => {
    expect(await audit("--format", "json")).toContain(JSON.stringify(`src/${name}`));
  });
});
