import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { connect, type ToolResult } from "./client.js";
import { FAKE_TOKEN, LEAK, project, type Output } from "./fixture.js";

const read = (result: ToolResult): Output => JSON.parse(result.content[0]!.text);
const ARGS = { modules: ["secret"] };
const FIXED = "export const token = process.env.TOKEN;\n";

/** Audits, lets `edit` change the project, then verifies. */
async function afterEdit(edit: (p: ReturnType<typeof project>) => void, files: Record<string, string> = { "src/a.ts": LEAK }, ci = ""): Promise<Output> {
  const p = project(files);
  const client = connect(p.root, ci);
  await client.call("muraqib_audit", ARGS);
  edit(p);
  const result = await client.call("muraqib_verify", ARGS);
  client.close();
  expect(result.content[0]!.text).not.toContain(FAKE_TOKEN);
  return read(result);
}

describe("muraqib_verify", () => {
  test("a real fix is fixed", async () => {
    const out = await afterEdit((p) => p.write("src/a.ts", FIXED));
    expect(out).toMatchObject({ clean_fix: true, counts: { fixed: 1, hidden: 0, introduced: 0 } });
  });

  test("a finding that only moved is remaining", async () => {
    const out = await afterEdit((p) => p.write("src/a.ts", `\n\n${LEAK}`));
    expect(out.counts).toMatchObject({ remaining: 1, fixed: 0, introduced: 0 });
  });

  test("a new finding is introduced", async () => {
    const out = await afterEdit((p) => p.write("src/b.ts", LEAK));
    expect(out).toMatchObject({ clean_fix: false, counts: { introduced: 1, remaining: 1 } });
  });

  test("an ignore comment is hidden, not fixed", async () => {
    const out = await afterEdit((p) => p.write("src/a.ts", `${LEAK.trimEnd()} // muraqib-ignore-secret\n`));
    expect(out).toMatchObject({ clean_fix: false, counts: { hidden: 1, fixed: 0, introduced: 0 } });
    expect(out.newIgnoreComments).toEqual([{ file: "src/a.ts", line: 1, marker: "muraqib-ignore-secret" }]);
  });

  test("in CI, where the core refuses the comment, the secret is remaining", async () => {
    const out = await afterEdit((p) => p.write("src/a.ts", `${LEAK.trimEnd()} // muraqib-ignore-secret\n`), { "src/a.ts": LEAK }, "true");
    expect(out).toMatchObject({ clean_fix: false, counts: { remaining: 1, introduced: 0, hidden: 0, fixed: 0 } });
  });

  test(".muraqibignore is hidden, not fixed", async () => {
    const out = await afterEdit((p) => p.write(".muraqibignore", "src/a.ts\n"));
    expect(out).toMatchObject({ clean_fix: false, ignoreFileChanged: true, counts: { hidden: 1, fixed: 0 } });
  });

  test("a new finding written with an ignore comment is reported", async () => {
    const out = await afterEdit((p) => p.write("src/b.ts", `${LEAK.trimEnd()} // muraqib-ignore-secret\n`));
    expect(out).toMatchObject({ clean_fix: false, counts: { hidden: 1, remaining: 1 } });
  });

  test("a security ignore comment is noticed although the core cannot disregard it", async () => {
    const out = await afterEdit((p) => p.write("src/a.ts", "// muraqib-ignore-security\nexport const x = 1;\n"));
    expect(out).toMatchObject({ clean_fix: false, counts: { hidden: 1, fixed: 0 } });
  });

  test("a deleted or renamed file is not called fixed", async () => {
    const removed = await afterEdit((p) => rmSync(join(p.root, "src/a.ts")));
    expect(removed.counts).toMatchObject({ fileRemoved: 1, fixed: 0 });
    const oversized = await afterEdit((p) => p.write("src/a.ts", `//${"x".repeat(3000)}\n${LEAK}`));
    expect(oversized.counts.fixed).toBe(0);
    const renamed = await afterEdit((p) => renameSync(join(p.root, "src/a.ts"), join(p.root, "src/c.ts")));
    expect(renamed.counts).toMatchObject({ fileRemoved: 1, introduced: 1 });
  });

  test("a second audit does not move the baseline", async () => {
    const p = project({ "src/a.ts": LEAK });
    const client = connect(p.root);
    await client.call("muraqib_audit", ARGS);
    p.write("src/a.ts", FIXED);
    await client.call("muraqib_audit", ARGS);
    expect(read(await client.call("muraqib_verify", ARGS)).counts.fixed).toBe(1);
    await client.call("muraqib_audit", { ...ARGS, new_baseline: true });
    expect(read(await client.call("muraqib_verify", ARGS)).counts.fixed).toBe(0);
    client.close();
  });

  test("needs an audit first", async () => {
    const client = connect(project().root);
    const result = await client.call("muraqib_verify");
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("muraqib_audit");
    client.close();
  });
});
