import { describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { performDeadCodeAudit } from "../../../src/rules/dead-code-guard";
import { createLazyLineLocator, createLineLocator } from "../../../src/utils/line-index";

/** The formula the locator replaces: correct, but it re-reads the text before the offset on every call. */
const referenceLine = (content: string, offset: number): number => content.slice(0, offset).split("\n").length;

/** Every offset of `content`, plus the end-of-text position. */
const allOffsets = (content: string, stride = 1): number[] => Array.from({ length: Math.ceil((content.length + 1) / stride) }, (_, index) => index * stride);

const LINE_FIRST = 1;
const LINE_SECOND = 2;
const LINE_THIRD = 3;
const LINE_FOURTH = 4;
const EMPTY_FUNCTION_LINE = 3;
const CORPUS_LINES = 6000;
const CARRIAGE_RETURN_EVERY = 3;
const OFFSET_STRIDE = 7;
const LARGE_FILE_FUNCTIONS = 15000;
const LARGE_FILE_MIN_BYTES = 800_000;
const LARGE_FILE_BUDGET_MS = 2000;

describe("createLineLocator", () => {
  it("numbers lines from 1 and counts a newline as the end of its own line", () => {
    const content = "a\nb\n\nc";
    expect(allOffsets(content).slice(0, content.length).map(createLineLocator(content))).toEqual([
      LINE_FIRST,
      LINE_FIRST,
      LINE_SECOND,
      LINE_SECOND,
      LINE_THIRD,
      LINE_FOURTH,
    ]);
  });

  it("treats an empty text as one line", () => {
    expect(createLineLocator("")(0)).toBe(LINE_FIRST);
  });

  it("agrees with the slice-and-split formula at every offset of a CRLF text", () => {
    const content = "first\r\nsecond\r\n\r\nthird\rstill third\r\nlast";
    const offsets = allOffsets(content);
    expect(offsets.map(createLineLocator(content))).toEqual(offsets.map((offset) => referenceLine(content, offset)));
  });

  it("counts a lone carriage return as part of its line, as the old formula did", () => {
    const content = "a\rb\nc";
    const offsets = allOffsets(content);
    expect(offsets.map(createLineLocator(content))).toEqual(offsets.map((offset) => referenceLine(content, offset)));
    expect(createLineLocator(content)(content.indexOf("b"))).toBe(LINE_FIRST);
  });

  it("maps an offset past the end to the last line", () => {
    const content = "a\nb";
    expect(createLineLocator(content)(content.length * content.length)).toBe(content.split("\n").length);
  });

  it("agrees with the formula across a large mixed-ending text", () => {
    const content = Array.from({ length: CORPUS_LINES }, (_, index) => `line ${index}${index % CARRIAGE_RETURN_EVERY === 0 ? "\r" : ""}`).join("\n");
    const offsets = allOffsets(content, OFFSET_STRIDE);
    expect(offsets.map(createLineLocator(content))).toEqual(offsets.map((offset) => referenceLine(content, offset)));
  });
});

describe("createLazyLineLocator", () => {
  it("answers like the eager locator", () => {
    const content = "x\ny\r\nz";
    const offsets = allOffsets(content);
    expect(offsets.map(createLazyLineLocator(content))).toEqual(offsets.map(createLineLocator(content)));
  });
});

/** Runs the dead-code audit over one `lib/<name>` file in a throwaway project. */
function auditSingleFile(name: string, source: string): ReturnType<typeof performDeadCodeAudit> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-lines-"));
  try {
    fs.mkdirSync(path.join(dir, "lib"));
    fs.writeFileSync(path.join(dir, "lib", name), source);
    return performDeadCodeAudit(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("dead-code line numbers", () => {
  it("reports the same lines in an LF file and its CRLF twin", () => {
    const lf = "export const a = 1;\n\nexport function empty() {}\nexport const b = () => { return 1; };\n";
    const crlf = lf.split("\n").join("\r\n");

    const [lfResult, crlfResult] = [lf, crlf].map((source) => auditSingleFile("m.ts", source));

    expect(crlfResult?.emptyFunctions).toEqual(lfResult?.emptyFunctions);
    expect(crlfResult?.unusedExports).toEqual(lfResult?.unusedExports);
    expect(lfResult?.emptyFunctions).toEqual([`lib/m.ts:${EMPTY_FUNCTION_LINE} (empty)`]);
    expect(lfResult?.unusedExports[0]?.startsWith("lib/m.ts:1 ")).toBe(true);
  });

  it("handles an 800 KB file with thousands of exports quickly and numbers every line", () => {
    const source = Array.from({ length: LARGE_FILE_FUNCTIONS }, (_, index) => `export function f${index}(x: number) { return x + ${index}; }`).join("\n") + "\n";
    expect(source.length).toBeGreaterThan(LARGE_FILE_MIN_BYTES);

    const started = Date.now();
    const result = auditSingleFile("big.ts", source);
    const elapsed = Date.now() - started;

    expect(result.unusedExports).toHaveLength(LINE_FIRST);
    expect(result.unusedExports[0]?.startsWith("lib/big.ts:1 (f0, f1, ")).toBe(true);
    expect(elapsed).toBeLessThan(LARGE_FILE_BUDGET_MS);
  });
});
