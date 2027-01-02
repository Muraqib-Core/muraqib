import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { CommandChecker, runCommand, typeCheckBlocker } from "../../../../src/agent-v2/fix/command-check.js";
import { nodeCmd } from "./command-helpers.js";
import { fixOf, put } from "./helpers.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-v2-count-"));
  roots.push(dir);
  put(dir, "flag.txt", "off\n");
  return dir;
}

/** A command that prints diagnostic lines: `errors` normally, `whenOn` once `flag.txt` says "on". Portable to cmd.exe. */
function printer(errors: number, whenOn: number): string {
  return nodeCmd(`const on=require('fs').readFileSync('flag.txt','utf8').trim()==='on';const n=on?${whenOn}:${errors};Array.from({length:n}).forEach((_,i)=>console.log('a.ts('+i+',1): error TS7006: x'));process.exit(n?1:0)`);
}

describe("runCommand counts compiler errors", () => {
  test("counts every error line, also when the output is larger than the kept tail", async () => {
    const run = await runCommand(nodeCmd("Array.from({length:5000}).forEach((_,i)=>console.log('a.ts('+i+',1): error TS2322: '+'x'.repeat(40)))"), process.cwd(), 30_000);
    expect(run.tsErrors).toBe(5000);
    expect(run.output.split("\n").length).toBeLessThanOrEqual(20);
  });

  test("counts nothing for ordinary output", async () => {
    const run = await runCommand(nodeCmd("console.log('all good, no error here')"), process.cwd(), 30_000);
    expect(run).toMatchObject({ ok: true, tsErrors: 0 });
  });
});

describe("CommandChecker.countErrors", () => {
  const checker = (dir: string): CommandChecker => new CommandChecker({ commands: [], timeoutMs: 30_000, projectRoot: dir });

  test("returns the counts before and after the edit", async () => {
    const dir = root();
    const fix = fixOf({ edits: [{ file: "flag.txt", content: "on\n" }] });
    const counted = await checker(dir).countErrors(dir, fix, printer(1, 4));
    expect(counted).toMatchObject({ ok: true, before: 1, after: 4 });
  });

  test("a project that already fails is measured by the difference, not refused", async () => {
    const dir = root();
    const counted = await checker(dir).countErrors(dir, fixOf({ edits: [{ file: "flag.txt", content: "on\n" }] }), printer(2, 2));
    expect(counted).toMatchObject({ ok: true, before: 2, after: 2 });
  });

  test("a command that fails without any diagnostic cannot be measured", async () => {
    const dir = root();
    const counted = await checker(dir).countErrors(dir, fixOf(), nodeCmd("process.exit(3)"));
    expect(counted).toEqual({ ok: false, reason: expect.stringContaining("could not measure the errors before") });
  });

  test("the real project is not written", async () => {
    const dir = root();
    await checker(dir).countErrors(dir, fixOf({ edits: [{ file: "flag.txt", content: "on\n" }] }), printer(0, 1));
    expect(await runCommand(nodeCmd("process.stdout.write(require('fs').readFileSync('flag.txt','utf8'))"), dir, 30_000)).toMatchObject({ output: "off" });
  });
});

/** A command that prints `normally`, or `whenOn` once `flag.txt` says "on". */
function diagnostics(normally: readonly string[], whenOn: readonly string[]): string {
  return nodeCmd(`const on=require('fs').readFileSync('flag.txt','utf8').trim()==='on';const out=on?${JSON.stringify(whenOn).replaceAll('"', "'")}:${JSON.stringify(normally).replaceAll('"', "'")};out.forEach((l)=>console.log(l));process.exit(out.length?2:0)`);
}

const REMOVED_OPTION = "tsconfig.json(3,25): error TS5102: Option baseUrl has been removed.";
const SYNTAX_ERROR = "src/a.ts(1,16): error TS1005: semicolon expected.";
const TYPE_ERROR = "src/a.ts(7,24): error TS7006: Parameter x implicitly has an any type.";

describe("a compiler that stops before it checks types", () => {
  const checker = (dir: string): CommandChecker => new CommandChecker({ commands: [], timeoutMs: 30_000, projectRoot: dir });
  const turnOn = fixOf({ edits: [{ file: "flag.txt", content: "on\n" }] });

  test.each([
    ["a removed option (TypeScript 7)", REMOVED_OPTION],
    ["a deprecated option (TypeScript 6)", "tsconfig.json(3,25): error TS5101: Option baseUrl is deprecated."],
    ["a missing type library", "error TS2688: Cannot find type definition file for nope."],
    ["a syntax error", SYNTAX_ERROR],
  ])("is recognised: %s", (_name, line) => {
    expect(typeCheckBlocker([line])).toBe(line);
  });

  test("is not assumed for type errors or for an unknown option, after which the code is still checked", () => {
    expect(typeCheckBlocker([TYPE_ERROR, "tsconfig.json(3,25): error TS5023: Unknown compiler option x."])).toBeUndefined();
  });

  test.each([
    "src/a.tsx(1,9): error TS1382: Unexpected token.",
    "src/a.js(1,18): error TS8010: Type annotations can only be used in TypeScript files.",
    "src/a.ts(2,1): error TS1472: 'catch' or 'finally' expected.",
    "src/a.tsx(1,1): error TS2657: JSX expressions must have one parent element.",
  ])("treats %s as a stop", (line) => {
    expect(typeCheckBlocker([line])).toBe(line);
  });

  test("a type error in a source file proves types were checked", () => {
    const missingBase = "error TS6053: File './missing.json' not found.";
    expect(typeCheckBlocker([missingBase, TYPE_ERROR])).toBeUndefined();
    expect(typeCheckBlocker([missingBase])).toBe(missingBase);
  });

  test("countErrors does not compare counts when the unchanged project is blocked", async () => {
    const dir = root();
    const counted = await checker(dir).countErrors(dir, turnOn, diagnostics([REMOVED_OPTION], [REMOVED_OPTION]));
    expect(counted).toEqual({ ok: false, reason: expect.stringContaining("stops before it checks types") });
  });

  test("countErrors says when the change is what blocks the compiler, even with fewer errors", async () => {
    const dir = root();
    const counted = await checker(dir).countErrors(dir, turnOn, diagnostics([TYPE_ERROR, TYPE_ERROR], [SYNTAX_ERROR]));
    expect(counted).toMatchObject({ ok: true, before: 2, after: 1, stopped: SYNTAX_ERROR });
  });

  test("measureErrors reports no lines from a blocked run", async () => {
    const dir = root();
    expect(await checker(dir).measureErrors(dir, [], diagnostics([REMOVED_OPTION], []))).toMatchObject({ ok: false });
  });
});
