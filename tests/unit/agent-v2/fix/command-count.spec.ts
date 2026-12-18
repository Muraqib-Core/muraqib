import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { CommandChecker, runCommand } from "../../../../src/agent-v2/fix/command-check.js";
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
