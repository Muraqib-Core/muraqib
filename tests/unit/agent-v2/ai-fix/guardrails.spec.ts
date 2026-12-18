import { describe, expect, test } from "vitest";
import { replacementProblem } from "../../../../src/agent-v2/ai-fix/guardrails.js";

const ORIGINAL = "export function add(a, b) {";

describe("replacementProblem", () => {
  test("accepts a pure insertion of types", () => {
    expect(replacementProblem(ORIGINAL, "export function add(a: number, b: number): number {")).toBeUndefined();
  });

  test.each([
    ["any", "export function add(a: any, b: number) {"],
    ["as any", "export function add(a, b) { return (a as any); {"],
    ["@ts-ignore", "export function add(a, b) { // @ts-ignore"],
    ["@ts-expect-error", "export function add(a, b) { /* @ts-expect-error */"],
    ["eslint-disable", "export function add(a, b) { // eslint-disable-line"],
    ["@ts-nocheck", "export function add(a, b) { // @ts-nocheck"],
  ])("refuses %s", (_name, line) => {
    expect(replacementProblem(ORIGINAL, line)).toBeDefined();
  });

  test("refuses unknown, a dynamic import and a template literal", () => {
    expect(replacementProblem(ORIGINAL, "export function add(a: import('x').T, b) {")).toContain("dynamic import or require");
    expect(replacementProblem(ORIGINAL, "export function add(a: `x`, b) {")).toContain("template literal");
  });

  test("refuses a rewrite that removes or changes code", () => {
    expect(replacementProblem(ORIGINAL, "export function add(a: number) {")).toContain("changes code");
    expect(replacementProblem(ORIGINAL, "export function sub(a: number, b: number) {")).toContain("changes code");
  });

  test("refuses several lines, the same line, and a long insertion", () => {
    expect(replacementProblem(ORIGINAL, "export function add(a: number, b) {\nreturn 1;")).toContain("single line");
    expect(replacementProblem(ORIGINAL, ORIGINAL)).toContain("same line");
    expect(replacementProblem(ORIGINAL, `export function add(a: ${"X".repeat(100)}, b) {`)).toContain("more than");
  });
});
