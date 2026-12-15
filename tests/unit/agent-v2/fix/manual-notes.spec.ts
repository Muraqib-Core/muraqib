import { describe, expect, test } from "vitest";
import { formatFixReport } from "../../../../src/agent-v2/fix/report.js";
import type { FixSessionResult } from "../../../../src/agent-v2/fix/session.js";

const base: FixSessionResult = { ok: true, mode: "propose", outcomes: [], decisions: [], skipped: [], patch: "" };

describe("manual steps with a reason appear in the fix report", () => {
  test("nothing is printed when there are none", () => {
    expect(formatFixReport(base)).not.toContain("Left for you, with the reason");
  });

  test("each note names the file and the reason", () => {
    const text = formatFixReport({ ...base, manualNotes: [{ issueId: "a", file: ".env", reason: 'run "git rm --cached .env" yourself' }, { issueId: "b", reason: "no file" }] });
    expect(text).toContain('  - .env: run "git rm --cached .env" yourself');
    expect(text).toContain("  - b: no file");
  });

  test("a long list is cut at 10 and says how many more", () => {
    const notes = Array.from({ length: 13 }, (_, i) => ({ issueId: `i${i}`, file: `f${i}.ts`, reason: "r" }));
    const text = formatFixReport({ ...base, manualNotes: notes });
    expect(text).toContain("f9.ts");
    expect(text).not.toContain("f10.ts");
    expect(text).toContain("... and 3 more");
  });
});
