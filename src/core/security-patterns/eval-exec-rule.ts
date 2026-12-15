/**
 * SEC_EVAL_INPUT and SEC_EXEC_INPUT: request input that reaches `eval` or a shell command.
 *
 * Reported:
 * - `eval(<request input>)`, for example `eval(req.body.expression)`;
 * - `exec(...)` / `execSync(...)` (also `child_process.exec`, and a name made with `promisify(exec)`) whose command is
 *   built from request input by interpolation or concatenation: `exec(\`ping -c 1 ${req.query.host}\`)`;
 * - `spawn(...)` / `spawnSync(...)` with `shell: true` (or a shell path) and request input in the command or arguments.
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
/** `from "child_process"`, `require("node:child_process")` and `import("child_process")`. */
const CHILD_PROCESS_IMPORT = /\b(?:from|require\s*\(|import\s*\()\s*["'](?:node:)?child_process["']/g;
/** A `shell` option that is `true` or a shell path. */
const SHELL_OPTION = /\bshell\s*:\s*(?:true\b|["'`])/;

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

function execFindings(view: SourceView, input: RequestInput, found: SecurityPatternFinding[]): void {
  const report = (index: number, args: Span[]): void => {
    const command = args[0];
    if (command !== undefined && input.isRequestDerived(command)) found.push({ code: "SEC_EXEC_INPUT", line: view.lineAt(index), detail: "a shell command is built from request input" });
  };
  callsOf(view, EXEC_CALL, report);
  const names = promisifiedNames(view);
  if (names.length > 0) {
    const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    callsOf(view, new RegExp(`(?<![\\w$.])(?:${escaped.join("|")})\\s*\\(`, "g"), report);
  }
  callsOf(view, SPAWN_CALL, (index, args) => {
    const usesShell = args.slice(1).some((span) => SHELL_OPTION.test(view.source.slice(span.start, span.end)));
    const carriesInput = args.slice(0, 2).some((span) => input.isRequestDerived(span));
    if (usesShell && carriesInput) found.push({ code: "SEC_EXEC_INPUT", line: view.lineAt(index), detail: "a shell command is built from request input" });
  });
}

/** Reports `eval` and shell commands built from request input. */
export const evalExecRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  const input = createRequestInput(view);
  callsOf(view, EVAL_CALL, (index, args) => {
    const code = args[0];
    if (code !== undefined && input.isRequestDerived(code)) found.push({ code: "SEC_EVAL_INPUT", line: view.lineAt(index), detail: "request input is passed to eval" });
  });
  if (importsChildProcess(view)) execFindings(view, input, found);
  return found;
};
