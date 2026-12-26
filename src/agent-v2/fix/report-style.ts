/**
 * @file src/agent-v2/fix/report-style.ts
 * @description How `muraqib-agent fix` looks in an interactive terminal: long lines wrapped under their own indent,
 * and Muraqib's colours. Piped output is left exactly as `formatFixReport` wrote it.
 */
import chalk from "chalk";
import { BRAND } from "../../shared/brand.js";

/** Widest line, however wide the terminal is: longer lines are hard to read. */
const MAX_WIDTH = 96;
const MIN_WIDTH = 40;

/** Command output quoted under a fix: its layout is its own. */
const QUOTED = /^\s*\|/;

/** A command to copy: the terminal may soft-wrap it, but a line break of ours would split the copied command. */
const COMMAND = /^\s*(?:apply with: |--choose )/;

/** Wraps one line at spaces, continuation lines indented past the first; a word is never cut, so paths stay whole. */
function wrapLine(line: string, width: number): string[] {
  // A section rule is shortened to the window instead of wrapping onto a second line.
  if (line.startsWith("\u2500\u2500 ")) return [line.slice(0, width)];
  if (line.length <= width || QUOTED.test(line) || COMMAND.test(line)) return [line];
  const indent = /^\s*(?:- |[A-Za-z]+:\s+)?/.exec(line)?.[0] ?? "";
  const hang = " ".repeat(Math.min(indent.length === 0 ? 3 : indent.length, width / 2));
  const lines: string[] = [];
  let current = line.slice(0, indent.length);
  for (const word of line.slice(indent.length).split(" ")) {
    const open = current.trim() === "" || current === indent;
    if (!open && current.length + 1 + word.length > width) {
      lines.push(current);
      current = `${hang}${word}`;
    } else current += open ? word : ` ${word}`;
  }
  return [...lines, current];
}

/** The two commands a reader copies go on lines of their own. */
function splitCommands(line: string): string[] {
  const apply = / \(apply with: (git apply .+)\)$/.exec(line);
  if (apply?.[1] !== undefined) return [line.slice(0, apply.index), `  apply with: ${apply[1]}`];
  const choose = / {3}\((--choose \S+)\)$/.exec(line);
  if (choose?.[1] !== undefined) return [line.slice(0, choose.index), `      ${choose[1]}`];
  return [line];
}

/** Fixes of one run are mostly checked the same way; the long line is shown once, then referred to. */
function shortenRepeatedChecks(lines: readonly string[]): string[] {
  let previous: string | undefined;
  return lines.map((line) => {
    if (!/^\s*checked: /.test(line)) return line;
    const repeated = line === previous;
    previous = line;
    return repeated ? line.replace(/checked: .*/, "checked: same as above") : line;
  });
}

function paint(line: string): string {
  const gold = chalk.hex(BRAND.gold);
  if (line.startsWith("\u2500\u2500 ")) return gold.bold(line);
  if (/^ [\u2571\u2572] /.test(line)) return line.replace(/[\u2580-\u259f]+/, (iris) => gold(iris)).replace(/Muraqib agent fix.*/, (name) => gold.bold(name));
  if (line.startsWith("Decision needed")) return chalk.bold(line);
  return line
    .replace(/^\[(accepted|verified|applied)\]/, (tag) => chalk.hex(BRAND.ok).bold(tag))
    .replace(/^\[rejected\]/, (tag) => chalk.hex(BRAND.critical).bold(tag))
    .replace(/^\[declined\]/, (tag) => chalk.hex(BRAND.muted).bold(tag))
    .replace(/^(\s*)WARNING:/, (_match, indent: string) => `${indent}${gold.bold("WARNING:")}`)
    .replace(/^(\s*)(checked: .*)$/, (_match, indent: string, rest: string) => `${indent}${chalk.hex(BRAND.muted)(rest)}`);
}

/**
 * Style a plain report for a terminal.
 *
 * @param text - Output of `formatFixReport`, or a notice
 * @param columns - Width of the terminal, when known
 * @returns The same words, wrapped and coloured
 */
export function styleForTerminal(text: string, columns: number | undefined): string {
  const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, columns ?? MAX_WIDTH));
  return shortenRepeatedChecks(text.split("\n"))
    .flatMap(splitCommands)
    .flatMap((line) => wrapLine(line, width).map(paint))
    .join("\n");
}
