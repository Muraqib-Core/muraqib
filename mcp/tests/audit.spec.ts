import { describe, expect, test } from "vitest";
import { clean } from "../src/clean.js";
import { connect, type ToolResult } from "./client.js";
import { FAKE_TOKEN, LEAK, project, type Output } from "./fixture.js";

const read = (result: ToolResult): Output => JSON.parse(result.content[0]!.text);

describe("muraqib_audit", () => {
  test("reports a secret without showing it, and pages the findings", async () => {
    const { root } = project({ "src/a.ts": LEAK, "src/b.ts": LEAK });
    const client = connect(root);
    const first = await client.call("muraqib_audit", { modules: ["secret"], limit: 1 });
    expect(first.isError).toBeUndefined();
    expect(first.content[0]!.text).not.toContain(FAKE_TOKEN);
    expect(first.content[0]!.text).not.toContain(root);
    const page = read(first);
    expect(page).toMatchObject({ verdict: "fail", total: 2, has_more: true, next_offset: 1 });
    expect(page.issues).toHaveLength(1);
    const second = read(await client.call("muraqib_audit", { modules: ["secret"], limit: 1, offset: 1 }));
    expect(second.issues[0]?.file).not.toBe(page.issues[0]?.file);
    expect(second.has_more).toBe(false);
    client.close();
  });

  test.each([{ path: ".." }, { projectRoot: "/" }, { securityUrl: "http://example.com" }, { aiAdvisory: true }, { docker: true }])(
    "refuses %o",
    async (args) => {
      const client = connect(project().root);
      expect((await client.call("muraqib_audit", args)).isError).toBe(true);
      client.close();
    }
  );

  test("text from the project loses control characters and is cut", () => {
    const out = clean({ message: `a\u001b[31m\n\u202e${"x".repeat(900)}` });
    // eslint-disable-next-line no-control-regex -- checking that control characters are gone
    expect(out.message).not.toMatch(/[\u0000-\u001f\u202e]/);
    expect(out.message.length).toBeLessThan(510);
  });
});
