/**
 * SEC_EVAL_INPUT and SEC_EXEC_INPUT: request input that reaches `eval` or a shell command.
 *
 * Reported:
 * - `eval(<request input>)`, for example `eval(req.body.expression)`, and the same input compiled by `new Function(...)`
 *   or Node's `vm` (`vm.runInNewContext(req.body.code)`);
 * - `exec(...)` / `execSync(...)` (also `child_process.exec`, and a name made with `promisify(exec)`) whose command is
 *   built from request input by interpolation or concatenation: `exec(\`ping -c 1 ${req.query.host}\`)`;
 * - `spawn(...)` / `spawnSync(...)` / `execFile(...)` with `shell: true` (or a shell path), or whose program is a shell
 *   given a command string (`spawn("sh", ["-c", ...])`), and request input in the command or arguments;
 * - the same calls under another name (`const { exec: run } = require("child_process")`).
 *
 * Request input is text that reads from the request (`req.*`, `request.*`, `ctx.query`, `c.req`, bare `body` /
 * `query` / `params` / `searchParams`) or a variable of the same file assigned from it, see `request-input.ts`.
 *
 * Not reported: a static command (`exec("ls -la")`), a constant interpolation, a number made with `Number(...)`,
 * `execFile` and `spawn` without a shell (their arguments are not parsed by a shell), `regex.exec(...)` and other
 * `.exec(` method calls, `.eval(` method calls, a file that never imports `child_process`, and text in comments
 * and strings. Input that reaches the sink through a function call or another file is not followed.
 */
import { createRequestInput, type RequestInput } from "./request-input.js";
import type { SourceView, Span } from "./source-view.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

const EVAL_CALL = /(?<![\w$.])eval\s*\(/g;
const EXEC_CALL = /(?<![\w$.])(?:exec|execSync)\s*\(|(?<![\w$])(?:child_process|childProcess|cp)\s*\.\s*(?:exec|execSync)\s*\(/g;
const SPAWN_CALL = /(?<![\w$.])(?:spawn|spawnSync)\s*\(|(?<![\w$])(?:child_process|childProcess|cp)\s*\.\s*(?:spawn|spawnSync)\s*\(/g;
/** `const run = promisify(exec)` / `util.promisify(child_process.exec)`: `run(...)` is `exec(...)`. */
const PROMISIFIED_EXEC = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:util\s*\.\s*)?promisify\s*\(\s*(?:(?:child_process|childProcess|cp)\s*\.\s*)?exec\s*\)/g;
/** `new Function(...)` and `Function(...)` compile their arguments as code, like `eval`. */
const FUNCTION_CALL = /(?<![\w$.])Function\s*\(/g;
/** `vm.runInNewContext(code)`, `new vm.Script(code)` and, in a file that imports `vm`, the same names on their own. */
const VM_CALL = /(?<![\w$.])vm\s*\.\s*(?:runInNewContext|runInThisContext|runInContext|compileFunction|Script)\s*\(/g;
const BARE_VM_CALL = /(?<![\w$.])(?:runInNewContext|runInThisContext|runInContext|compileFunction)\s*\(/g;
const VM_IMPORT = /\b(?:from|require\s*\(|import\s*\()\s*["'](?:node:)?vm["']/g;
/** A name that says nothing about where it came from: code generators call their source `body`. */
const UNTRACED_NAME = /^(?:body|query|params)$/;
/** `from "child_process"`, `require("node:child_process")` and `import("child_process")`. */
const CHILD_PROCESS_IMPORT = /\b(?:from|require\s*\(|import\s*\()\s*["'](?:node:)?child_process["']/g;
/** `const cp2 = require("child_process")`, `import * as proc from "node:child_process"`: group 1 is the module's name. */
const MODULE_NAME = /\b(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*["'](?:node:)?child_process["']\s*\)(?!\s*\.)|import\s+(?:\*\s*as\s+)?([A-Za-z_$][\w$]*)\s+from\s+["'](?:node:)?child_process["'])/g;
/** `const { exec: run } = require("child_process")` or `import { exec as run } from "child_process"`. */
const RENAMED_IMPORT = /\{([^{}]*)\}\s*(?:=\s*require\s*\(\s*|from\s+)["'](?:node:)?child_process["']/g;
const RENAMED_EXEC = /\b(?:exec|execSync)\s*(?::|\bas\b)\s*([A-Za-z_$][\w$]*)/g;
/** `spawn` and `execFile` calls, which run a shell when the program is one. */
const FILE_CALL = /(?<![\w$.])(?:execFile|execFileSync)\s*\(|(?<![\w$])(?:child_process|childProcess|cp)\s*\.\s*(?:execFile|execFileSync)\s*\(/g;
/** A program argument that is a shell, and the argument list that hands it a command string. */
const SHELL_PROGRAM = /^["'`](?:\/(?:usr\/)?bin\/)?(?:sh|bash|zsh|dash|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh)["'`]$/i;
const COMMAND_FLAG = /["'`](?:-c|\/c|-Command)["'`]/i;
/** A `shell` option that is `true` or a shell path. */
const SHELL_OPTION = /\bshell\s*:\s*(?:true\b|["'`])/;

/** Code compiled by `Function` or `vm`: every `Function` argument, the first `vm` argument. */
function compileFindings(view: SourceView, input: RequestInput, found: SecurityPatternFinding[]): void {
  const report = (index: number, codes: Span[]): void => {
    const derived = codes.some((code) => {
      const text = view.codeText(code).trim();
      return input.isRequestDerived(code) && (!UNTRACED_NAME.test(text) || input.isTaintedName(text));
    });
    if (derived) found.push({ code: "SEC_EVAL_INPUT", line: view.lineAt(index), detail: "request input is compiled and run as code" });
  };
  callsOf(view, FUNCTION_CALL, report);
  callsOf(view, VM_CALL, (index, args) => report(index, args.slice(0, 1)));
  if ([...view.source.matchAll(VM_IMPORT)].some((match) => view.isCode(match.index))) callsOf(view, BARE_VM_CALL, (index, args) => report(index, args.slice(0, 1)));
}

function importsChildProcess(view: SourceView): boolean {
  return [...view.source.matchAll(CHILD_PROCESS_IMPORT)].some((match) => view.isCode(match.index));
}

function callsOf(view: SourceView, pattern: RegExp, onCall: (index: number, args: Span[]) => void): void {
  for (const match of view.source.matchAll(pattern)) {
    if (!view.isCode(match.index)) continue;
    const args = view.callArguments(match.index + match[0].length - 1);
    if (args !== undefined) onCall(match.index, args);
  }
}

function promisifiedNames(view: SourceView): string[] {
  return [...view.source.matchAll(PROMISIFIED_EXEC)].filter((m) => view.isCode(m.index)).map((m) => m[1] ?? "").filter((name) => name !== "");
}

const escapeName = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Names under which the file holds `exec` itself, and the whole module. */
function execAliases(view: SourceView): { functions: string[]; modules: string[] } {
  const modules = [...view.source.matchAll(MODULE_NAME)].filter((m) => view.isCode(m.index)).map((m) => m[1] ?? m[2] ?? "");
  const functions = [...view.source.matchAll(RENAMED_IMPORT)]
    .filter((m) => view.isCode(m.index))
    .flatMap((m) => [...(m[1] ?? "").matchAll(RENAMED_EXEC)].map((renamed) => renamed[1] ?? ""));
  return { functions, modules: modules.filter((name) => !["", "cp", "child_process", "childProcess"].includes(name)) };
}

function execFindings(view: SourceView, input: RequestInput, found: SecurityPatternFinding[]): void {
  const report = (index: number, args: Span[]): void => {
    const command = args[0];
    if (command !== undefined && input.isRequestDerived(command)) found.push({ code: "SEC_EXEC_INPUT", line: view.lineAt(index), detail: "a shell command is built from request input" });
  };
  callsOf(view, EXEC_CALL, report);
  const aliases = execAliases(view);
  const names = [...promisifiedNames(view), ...aliases.functions];
  if (names.length > 0) callsOf(view, new RegExp(`(?<![\\w$.])(?:${names.map(escapeName).join("|")})\\s*\\(`, "g"), report);
  const modules = aliases.modules.map(escapeName).join("|");
  if (modules !== "") callsOf(view, new RegExp(`(?<![\\w$.])(?:${modules})\\s*\\.\\s*(?:exec|execSync)\\s*\\(`, "g"), report);
  const text = (span: Span | undefined): string => (span === undefined ? "" : view.source.slice(span.start, span.end).trim());
  const runsProgram = (index: number, args: Span[], shellOptionCounts: boolean): void => {
    const shellCommand = SHELL_PROGRAM.test(text(args[0])) && COMMAND_FLAG.test(text(args[1]));
    const usesShell = shellCommand || (shellOptionCounts && args.slice(1).some((span) => SHELL_OPTION.test(text(span))));
    const carriesInput = args.slice(0, 2).some((span) => input.isRequestDerived(span));
    if (usesShell && carriesInput) found.push({ code: "SEC_EXEC_INPUT", line: view.lineAt(index), detail: "a shell command is built from request input" });
  };
  callsOf(view, SPAWN_CALL, (index, args) => runsProgram(index, args, true));
  callsOf(view, FILE_CALL, (index, args) => runsProgram(index, args, true));
}

/** Reports `eval` and shell commands built from request input. */
export const evalExecRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  const input = createRequestInput(view);
  callsOf(view, EVAL_CALL, (index, args) => {
    const code = args[0];
    if (code !== undefined && input.isRequestDerived(code)) found.push({ code: "SEC_EVAL_INPUT", line: view.lineAt(index), detail: "request input is passed to eval" });
  });
  compileFindings(view, input, found);
  if (importsChildProcess(view)) execFindings(view, input, found);
  return found;
};
