import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performDeadCodeAudit } from "../../../src/rules/dead-code-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dead-noop-"));
  fs.mkdirSync(path.join(dir, "src"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The names reported as empty functions for one source file. */
function emptyNames(source: string): string[] {
  fs.writeFileSync(path.join(dir, "src", "a.ts"), source);
  return performDeadCodeAudit(dir).emptyFunctions.map((entry) => /\((.*)\)$/.exec(entry)?.[1] ?? entry);
}

describe("EMPTY_FUNCTION still reports a function that does nothing", () => {
  it.each([
    ["a declaration", "export function cleanup() {}", "cleanup"],
    ["an async declaration", "export async function warmUp() {}", "warmUp"],
    ["an arrow function constant", "export const reset = () => {};", "reset"],
    ["an arrow with a type annotation", "export const reset: () => void = () => {};", "reset"],
    ["a declaration named like noop but not starting with it", "export function isNoop() {}", "isNoop"],
  ])("%s", (_name, source, expected) => {
    expect(emptyNames(source)).toEqual([expected]);
  });
});

describe("EMPTY_FUNCTION skips a deliberate no-op", () => {
  it.each([
    ["a destructured default prop", "export function Dialog({ onClose = () => {} }: Props): void {\n  onClose();\n}"],
    ["a default parameter", "export function run(job: Job, done = () => {}): void {\n  job(done);\n}"],
    ["a default after other props", "export function Row({ id, onSelect = () => {}, onHover = () => {} }: P): void {\n  use(id, onSelect, onHover);\n}"],
    ["a declaration named noop", "export function noop() {}"],
    ["an arrow named noop", "const noop = () => {};\nexport default noop;"],
    ["a name that starts with _noop", "export const _noopLogger = () => {};"],
    ["a name that starts with Noop in any case", "export const NoopRef = () => {};"],
    ["an onX handler", "export const onChange = () => {};"],
    ["a handleX handler", "const handleSubmit = () => {};\nuse(handleSubmit);"],
    ["a handler named handler", "export const handler = () => {};"],
    ["a callback slot", "export const callback = async () => {};"],
    ["a reassigned placeholder", "function watch(): void {\n  let unsubscribe = () => {};\n  unsubscribe = subscribe();\n  unsubscribe();\n}"],
    ["a body that holds a comment", "export const later = () => {\n  // intentionally empty\n};"],
    ["a catch placeholder", "export function f(): void {\n  try {\n    run();\n  } catch {}\n}"],
    ["an interface stub", "export interface Api {\n  start(): void;\n  stop: () => void;\n}"],
    ["an abstract method", "export abstract class Base {\n  abstract run(): void;\n}"],
  ])("%s", (_name, source) => {
    expect(emptyNames(source)).toEqual([]);
  });
});

describe("EMPTY_FUNCTION is not fooled by a multi-line generic", () => {
  it("does not read a type annotation that spans lines as a function name", () => {
    const source = [
      "export function Form(): void {",
      "  const {",
      "    formState: { errors },",
      "  } = useForm<{",
      "    firstName: string;",
      "    lastName: string;",
      "  }>({ mode: 'onChange' });",
      "  const onValid = () => {};",
      "  use(errors, onValid);",
      "}",
    ].join("\n");
    expect(emptyNames(source)).toEqual([]);
  });
});

describe("EMPTY_FUNCTION: a no-op assigned to a member of another object is a stub", () => {
  it("does not report stream._read = () => {} or obj.method = async () => {}", () => {
    expect(emptyNames("export const s = new Readable();\ns._read = () => {};\nclient.close = async () => {};\n")).toEqual([]);
  });

  it("still reports a plain empty arrow constant next to it", () => {
    expect(emptyNames("s._read = () => {};\nexport const reset = () => {};\n")).toEqual(["reset"]);
  });
});
