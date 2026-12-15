import { describe, expect, it } from "vitest";
import { findSecurityPatterns, type SecurityRule } from "../../../../src/core/security-patterns/find-patterns.js";
import type { SecurityPatternFinding } from "../../../../src/core/security-patterns/types.js";

/** A rule that reports every line that contains `rejectUnauthorized`. */
const everyLine: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  for (const match of view.source.matchAll(/rejectUnauthorized/g)) {
    if (view.isCode(match.index)) found.push({ code: "SEC_TLS_DISABLED", line: view.lineAt(match.index), detail: "test" });
  }
  return found;
};

const lines = (content: string, file = "a.js"): number[] => findSecurityPatterns(content, file, [everyLine]).map((f) => f.line);

describe("findSecurityPatterns", () => {
  it("runs no rules and reads nothing when the guard has none", () => {
    expect(findSecurityPatterns("rejectUnauthorized", "a.js", [])).toEqual([]);
  });

  it("skips a file with none of the trigger words", () => {
    expect(findSecurityPatterns("const a = 1;\n", "a.js", [() => [{ code: "SEC_TLS_DISABLED", line: 1, detail: "x" }]])).toEqual([]);
  });

  it("ignores comments and strings", () => {
    expect(lines('// rejectUnauthorized\nconst s = "rejectUnauthorized";\nrejectUnauthorized;\n')).toEqual([3]);
  });

  it("skips a finding whose line or the line above carries the marker", () => {
    const text = ["rejectUnauthorized; // muraqib-ignore-security", "x();", "// muraqib-ignore-security", "rejectUnauthorized;", "rejectUnauthorized;"].join("\n");
    expect(lines(text)).toEqual([5]);
  });

  it("reports the same lines for LF and CRLF files", () => {
    const text = "a();\nrejectUnauthorized;\n// muraqib-ignore-security\nrejectUnauthorized;\nrejectUnauthorized;\n";
    expect(lines(text.replace(/\n/g, "\r\n"))).toEqual(lines(text));
    expect(lines(text)).toEqual([2, 5]);
  });

  it("reports one finding per code and line, in line order", () => {
    const twice: SecurityRule = (view) => [...everyLine(view), ...everyLine(view)];
    expect(findSecurityPatterns("a;\nrejectUnauthorized;\nrejectUnauthorized;\n", "a.ts", [twice]).map((f) => f.line)).toEqual([2, 3]);
  });

  it("is not confused by JSX text with an apostrophe", () => {
    const text = "export const A = () => <p>Don't stop</p>;\nrejectUnauthorized;\n";
    expect(lines(text, "A.jsx")).toEqual([2]);
  });
});
