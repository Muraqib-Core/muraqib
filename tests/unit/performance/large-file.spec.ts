import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { groupByRule } from "../../../src/cli/text-report.js";

/**
 * Each of these took from 20 seconds to several minutes while the work grew with the square of the file or of the
 * findings. The limit is far above what they take now, so a slow CI machine passes and a return of that growth does not.
 */
const LIMIT_MS = 30_000;
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function audit(source: string): ReturnType<typeof performAsyncAudit> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-large-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "a.ts"), source);
  return performAsyncAudit(root);
}

describe("large and unusual files", () => {
  test.each([
    ["unclosed request calls", `${'query("SELECT '.repeat(130)}\n`.repeat(200), 0],
    ["tens of thousands of floating calls", 'fetch("/a");\n'.repeat(30_000), 30_000],
    ["many calls on long lines", `${'query("SELECT 1");'.repeat(100)}\n`.repeat(200), 0],
    ["blocks that are never closed", '{ fetch("/a")\n'.repeat(15_000), 0],
    ["many then chains on one promise", "p.then(a)\n".repeat(30_000), undefined],
  ])("%s", (_name, source, expected) => {
    const result = audit(source);
    if (expected !== undefined) expect(result.findings.length).toBeGreaterThanOrEqual(expected);
  }, LIMIT_MS);

  test("a rule with a hundred thousand findings is grouped without copying the group each time", () => {
    const findings = Array.from({ length: 100_000 }, (_, line) => ({
      module: "async-guard", severity: "error", code: "ASYNC_FLOATING_PROMISE", title: "t", message: "m",
      recommendation: undefined, file: "a.ts", line, confidence: undefined, cycle: undefined,
    }));
    expect(groupByRule(findings)[0]?.findings).toHaveLength(findings.length);
  }, LIMIT_MS);
});
