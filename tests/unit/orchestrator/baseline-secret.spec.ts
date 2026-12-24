import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { AuditIssue, AuditResult } from "../../../src/core/types.js";
import { applyBaseline, buildBaseline } from "../../../src/orchestrator/baseline.js";

const issue = (code: string, file: string, line?: number): AuditIssue => ({
  code,
  severity: "critical",
  title: "t",
  tags: [],
  message: "masked WE****ET",
  location: line === undefined ? { file } : { file, line },
});
const result = (issues: AuditIssue[]): AuditResult => ({ status: "issues", module: "secret-guard", issues }) as AuditResult;

describe("baseline and secrets", () => {
  let root = "";
  const write = (text: string): void => writeFileSync(join(root, "s.ts"), text);
  const left = (now: AuditIssue, baseline: ReturnType<typeof buildBaseline>): number =>
    applyBaseline(root, [result([now])], baseline).results[0]?.issues.length ?? -1;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "muraqib-baseline-secret-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test.each(["SECRET_WEBHOOK_SECRET", "CONFIG_EXPOSED_SECRET"])("a new value that masks the same is new (%s)", (code) => {
    const line = code.startsWith("CONFIG") ? undefined : 1;
    write('const k = "WEaaaaET";\n');
    const baseline = buildBaseline(root, [result([issue(code, "s.ts", line)])]);
    expect(left(issue(code, "s.ts", line), baseline)).toBe(0);
    write('const k = "WEbbbbET";\n');
    expect(left(issue(code, "s.ts", line), baseline)).toBe(1);
  });

  test("moving or re-indenting the line keeps it accepted", () => {
    write('const k = "WEaaaaET";\n');
    const baseline = buildBaseline(root, [result([issue("SECRET_X", "s.ts", 1)])]);
    write('\r\n\r\n    const k = "WEaaaaET";\r\n');
    expect(left(issue("SECRET_X", "s.ts", 3), baseline)).toBe(0);
  });

  test("a changed PEM body is new", () => {
    const pem = (body: string): string => `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
    write(pem("aaaa"));
    const baseline = buildBaseline(root, [result([issue("SECRET_PRIVATE_KEY", "s.ts", 1)])]);
    write(pem("bbbb"));
    expect(left(issue("SECRET_PRIVATE_KEY", "s.ts", 1), baseline)).toBe(1);
  });

  test("an entry written without a content hash still accepts its finding", () => {
    write("x\n");
    const baseline = buildBaseline(root, [result([issue("SECRET_X", "s.ts", 1)])]);
    for (const entry of baseline.entries) delete entry.contentHash;
    write("y\n");
    expect(left(issue("SECRET_X", "s.ts", 1), baseline)).toBe(0);
  });

  test("an older entry without a file still accepts a dead-code finding that now has one", () => {
    const old = { ...issue("UNUSED_EXPORT", "s.ts", 1) };
    delete old.location;
    const baseline = buildBaseline(root, [result([old])]);
    expect(left(issue("UNUSED_EXPORT", "s.ts", 1), baseline)).toBe(0);
  });
});
