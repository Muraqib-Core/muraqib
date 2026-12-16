import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { insideTypeDeclaration, isDeclarationSignature } from "../../../src/utils/enclosing-function.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-sig-"));
  fs.mkdirSync(path.join(dir, "src"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Lines reported as floating promises for one source file. */
function floating(source: string): string[] {
  fs.writeFileSync(path.join(dir, "src", "a.ts"), source);
  return performAsyncAudit(dir).findings.filter((f) => f.code === "ASYNC_FLOATING_PROMISE").map((f) => `${f.line ?? 0}`);
}

describe("ASYNC_FLOATING_PROMISE does not read a declaration as a call", () => {
  it("skips a multi-line method signature in an interface (nest kafka.interface.ts shape)", () => {
    const source = [
      "export interface Admin {",
      "  fetch(request: {",
      "    replicaId?: number;",
      "    topics: Array<{ topic: string }>;",
      "  }): Promise<{ responses: string[] }>;",
      "  query(sql: string): Promise<void>;",
      "}",
    ].join("\n");
    expect(floating(source)).toEqual([]);
  });

  it("skips members of a type alias object type and a declare block", () => {
    const source = [
      "export type Client = {",
      "  request(url: string): Promise<void>;",
      "};",
      "declare namespace Api {",
      "  function fetch(url: string): Promise<void>;",
      "}",
    ].join("\n");
    expect(floating(source)).toEqual([]);
  });

  it("skips a class overload signature whose parameters span lines", () => {
    const source = [
      "export abstract class Http {",
      "  abstract fetch(",
      "    url: string,",
      "  ): Promise<void>;",
      "}",
    ].join("\n");
    expect(floating(source)).toEqual([]);
  });

  it("still reports a floating fetch call, also when its arguments span lines", () => {
    const source = [
      "export function load(): void {",
      "  fetch('/api/data');",
      "  fetch('/api/more', {",
      "    method: 'POST',",
      "  });",
      "}",
    ].join("\n");
    expect(floating(source)).toEqual(["2", "3"]);
  });

  it("still reports a floating call inside a function that sits next to an interface", () => {
    const source = [
      "interface Api { fetch(url: string): Promise<void> }",
      "export function load(): void {",
      "  fetch('/x');",
      "}",
    ].join("\n");
    expect(floating(source)).toEqual(["3"]);
  });
});

describe("enclosing-function type declaration helpers", () => {
  it("insideTypeDeclaration is true only inside interface, declare and type-alias blocks", () => {
    const code = "interface A {\n  x(): void;\n}\nfunction f() {\n  y();\n}\ntype T = {\n  z(): void;\n};";
    expect(insideTypeDeclaration(code, code.indexOf("x()"))).toBe(true);
    expect(insideTypeDeclaration(code, code.indexOf("y()"))).toBe(false);
    expect(insideTypeDeclaration(code, code.indexOf("z()"))).toBe(true);
  });

  it("isDeclarationSignature needs a return type after the parameter list", () => {
    expect(isDeclarationSignature("fetch(a: {\n b: 1;\n}): Promise<void>;", 0)).toBe(true);
    expect(isDeclarationSignature("fetch(a, {\n b: 1,\n});", 0)).toBe(false);
    expect(isDeclarationSignature("fetch(a)\n  .then(x);", 0)).toBe(false);
  });
});
