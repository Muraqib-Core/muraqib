import { describe, expect, test } from "vitest";
import { rankIssues } from "../../../src/agent-v2/planner.js";
import type { AgentIssue } from "../../../src/agent/types.js";

function issue(id: string, file: string): AgentIssue {
  return { id, module: "async-guard", code: "ASYNC_FLOATING_PROMISE", severity: "error", title: "t", message: "m", file, line: 1, tags: [] };
}

describe("Windows-style paths in the plan", () => {
  test("backslash paths rank like slash paths and are stored with slashes", () => {
    const steps = rankIssues([issue("a", "tests\\unit\\a.spec.ts"), issue("b", "src\\core\\b.ts"), issue("c", "lib\\c.ts")]);
    expect(steps.map((s) => s.issueId)).toEqual(["c", "b", "a"]);
    expect(steps.map((s) => s.file)).toEqual(["lib/c.ts", "src/core/b.ts", "tests/unit/a.spec.ts"]);
    expect(steps[1]?.reasons).toContain("in src/");
    expect(steps[2]?.reasons).toContain("in tests/examples/docs");
  });

  test("the same plan comes out for slash and backslash input", () => {
    const slash = rankIssues([issue("a", "src/x/b.ts"), issue("b", "src/x/a.ts")]);
    const back = rankIssues([issue("a", "src\\x\\b.ts"), issue("b", "src\\x\\a.ts")]);
    expect(back).toEqual(slash);
  });

  test.each(["src", "app", "pages", "components", "lib"])("%s/ is production code, ahead of other folders and of tests, with slashes or backslashes", (root) => {
    const other = issue("z", "scripts\\build.ts");
    const posix = rankIssues([other, issue("p", `${root}/x/File.tsx`), issue("t", "tests/File.spec.tsx")]);
    const win = rankIssues([other, issue("p", `${root}\\x\\File.tsx`), issue("t", "tests\\File.spec.tsx")]);
    expect(posix.map((s) => s.issueId)).toEqual(["p", "z", "t"]);
    expect(win.map((s) => s.issueId)).toEqual(["p", "z", "t"]);
    expect(posix[0]?.reasons).toContain(`in ${root}/`);
    expect(win[0]?.reasons).toContain(`in ${root}/`);
    expect(win[0]?.file).toBe(`${root}/x/File.tsx`);
  });

  test("a folder named like a production root but nested deeper is not production", () => {
    const steps = rankIssues([issue("a", "tools/app/x.ts"), issue("b", "app/x.ts")]);
    expect(steps.map((s) => s.issueId)).toEqual(["b", "a"]);
  });
});
