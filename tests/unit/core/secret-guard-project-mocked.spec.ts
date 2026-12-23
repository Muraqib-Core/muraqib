import { beforeEach, describe, expect, test, vi } from "vitest";

const findSecrets = vi.fn();
const listSecretFiles = vi.fn();
const readSecretFile = vi.fn();
vi.mock("../../../src/core/secret-detector.js", () => ({ findSecrets: (...a: unknown[]): unknown => findSecrets(...a) }));
vi.mock("../../../src/utils/secret-files.js", () => ({
  listSecretFiles: (...a: unknown[]): unknown => listSecretFiles(...a),
  readSecretFile: (...a: unknown[]): unknown => readSecretFile(...a),
}));

import { SecretGuard } from "../../../src/core/secret-guard.js";

beforeEach(() => {
  findSecrets.mockReset();
  listSecretFiles.mockReset();
  readSecretFile.mockReset();
  listSecretFiles.mockReturnValue([{ relativePath: "src/b.ts" }, { relativePath: "src/a.ts" }]);
  readSecretFile.mockReturnValue({ text: "x", binary: false });
});

describe("SecretGuard project scope with a mocked matcher", () => {
  test("skips pii, maps blocking, handles an undefined line, sorts", async () => {
    findSecrets.mockImplementation((_c: string, opts: { file: string }) =>
      opts.file === "src/b.ts"
        ? [
            { type: "pii", description: "pii", pattern: "p", blocking: false, line: 1 },
            { type: "api_key", description: "Key", pattern: "k", blocking: true, line: 9 },
            { type: "token", description: "Tok", pattern: "t", blocking: false },
          ]
        : [{ type: "token", description: "Tok", pattern: "t", blocking: false, line: 2 }],
    );
    const { issues } = await SecretGuard.forProject({ projectRoot: "/nowhere" }).execute();
    expect(issues).toHaveLength(3);
    expect(issues.map((i) => i.location?.file)).toEqual(["src/a.ts", "src/b.ts", "src/b.ts"]);
    const noLine = issues.find((i) => i.location?.file === "src/b.ts" && i.location.line === undefined);
    expect(noLine?.severity).toBe("warning");
    expect(noLine?.message).toBe("Tok (t) at src/b.ts");
    expect(noLine?.location !== undefined && "line" in noLine.location).toBe(false);
    const blocking = issues.find((i) => i.location?.line === 9);
    expect(blocking).toMatchObject({ severity: "critical", code: "SECRET_API_KEY", module: "secret-guard", message: "Key (k) at src/b.ts:9" });
  });

  test("a weak match with no line is kept even when the file has comments", async () => {
    findSecrets.mockReturnValue([{ type: "token", description: "T", pattern: "t", blocking: false }]);
    listSecretFiles.mockReturnValue([{ relativePath: "a.ts" }]);
    readSecretFile.mockReturnValue({ text: "// c\n", binary: false });
    expect((await SecretGuard.forProject({ projectRoot: "/x" }).execute()).issues).toHaveLength(1);
  });

  test("no matches gives no issues", async () => {
    findSecrets.mockReturnValue([]);
    expect((await SecretGuard.forProject({ projectRoot: "/x" }).execute()).issues).toEqual([]);
  });
});
