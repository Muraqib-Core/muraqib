/**
 * The secrets fixer must not put `process.env.NAME` where an expression is not allowed.
 */
import { describe, expect, it } from "vitest";
import { notAnExpressionReason } from "../../../../../src/agent-v2/fix/fixers/literal-position.js";

const reason = (source: string, file = "a.ts"): string | undefined => notAnExpressionReason(file, source, source.indexOf('"v"'));

describe("notAnExpressionReason", () => {
  it.each([
    ['export type Key = "v";', "a type"],
    ['export interface C {\n  apiKey: "v";\n}', "a type"],
    ['export enum Keys {\n  STRIPE = "v",\n}', "an enum member"],
    ['export const apiKey = "v" as const;', "as const"],
    ['export const apiKey = <const>"v";', "as const"],
    ['const a = <Provider apiKey="v" />;', "a JSX attribute"],
  ])("leaves %j to a person", (source, what) => {
    expect(reason(source, source.includes("<Provider") ? "a.jsx" : "a.ts")).toContain(what);
  });

  it.each([
    'export const apiKey = "v";',
    'export const apiKey: string =\r\n  "v";',
    'export const config = { apiKey: "v" } as const;',
    'export const apiKey = "v" as string;',
    'connect({ apiKey: "v" });',
    '\uFEFFexport const apiKey = "v";',
  ])("allows %j", (source) => {
    expect(reason(source)).toBeUndefined();
  });
});
