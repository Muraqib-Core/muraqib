import { describe, expect, it } from "vitest";
import { doubledQuote, provesHarmless, provesQuoteFree, stripsToHarmless } from "../../../../src/core/sql-injection/safe-regex.js";

const of = (regex: RegExp): { source: string; flags: string } => ({ source: regex.source, flags: regex.flags });

describe("provesHarmless", () => {
  it.each([/^\d+$/, /^[a-z_]+$/i, /^[A-Za-z0-9_.]{1,30}$/, /^\w+$/, /^(asc|desc)$/i, /^(?:a|b_c)$/, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{12}$/i, /^\d{4}-\d{2}-\d{2}$/])("accepts %s", (regex) => {
    expect(provesHarmless(of(regex))).toBe(true);
  });

  it.each([/\d+/, /^\d+/, /\d+$/, /^\d+$/m, /^[a-z ]+$/, /^[a-z']+$/, /^.+$/, /^[^;]+$/, /^\S+$/, /^a|b$/, /^[\w-]+$/, /^a--b$/, /^a-*$/, /^(a-)+$/, /^\d+\$/, /^(?!x)\w+$/])("rejects %s", (regex) => {
    expect(provesHarmless(of(regex))).toBe(false);
  });
});

describe("provesQuoteFree", () => {
  it.each([/^[\w .#-]+$/, /^[a-zA-Z0-9_.#-]+$/, /^[a-z ,:@/+]*$/i, /^\d+$/, /^\s*\w+\s*$/])("accepts %s", (regex) => {
    expect(provesQuoteFree(of(regex))).toBe(true);
  });

  it.each([/[\w-]+/, /^[\w-]+/, /^[\w-]+$/m, /^[\w']+$/, /^[\w"]+$/, /^[\w`]+$/, /^[\w\\]+$/, /^.+$/, /^\S+$/, /^\W$/, /^[^;]+$/, /^[\S]+$/, /^a|b$/, /^it's$/])("rejects %s", (regex) => {
    expect(provesQuoteFree(of(regex))).toBe(false);
  });
});

describe("doubledQuote", () => {
  it("accepts a global replacement of a name quote by two of them, and nothing else", () => {
    expect(doubledQuote(of(/"/g), '""')).toBe('"');
    expect(doubledQuote(of(/`/g), "``")).toBe("`");
    expect(doubledQuote(of(/"/), '""')).toBeUndefined();
    expect(doubledQuote(of(/"/g), '"')).toBeUndefined();
    expect(doubledQuote(of(/'/g), "''")).toBeUndefined();
  });
});

describe("stripsToHarmless", () => {
  it("needs a global, negated class of harmless characters", () => {
    expect(stripsToHarmless(of(/[^a-z0-9_]/gi))).toBe(true);
    expect(stripsToHarmless(of(/[^\w]+/g))).toBe(true);
    expect(stripsToHarmless(of(/[^a-z]/))).toBe(false);
    expect(stripsToHarmless(of(/[^a-z' ]/g))).toBe(false);
    expect(stripsToHarmless(of(/['"]/g))).toBe(false);
  });
});
