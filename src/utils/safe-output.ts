/**
 * @file src/utils/safe-output.ts
 * @description Neutralises untrusted text before it reaches a person: a terminal, a CI log, Markdown or HTML.
 *
 * File names, messages and titles come from the audited project. Printed raw, a newline in a file name starts a new
 * line (a GitHub Actions workflow command such as `::error::`, or a broken Markdown report), an ANSI sequence drives
 * the terminal, and a bidi override reorders what the reader sees. Such characters are shown escaped (`\n`, `\x1b`,
 * `\u202e`), never dropped. Letters of every language, ZWJ/ZWNJ and the RLM/LRM/ALM marks are left as they are.
 *
 * Only for human-readable output: JSON, SARIF, file reading, issue identity and baselines keep the raw text.
 */

/** C0 (tab and newline included), DEL, C1, the line and paragraph separators, bidi embeddings, overrides and isolates. */
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
/** {@link UNSAFE} without tab and newline, for text that is meant to have several lines. */
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const UNSAFE_IN_BLOCK = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

const NAMED: Readonly<Record<string, string>> = { "\t": "\\t", "\n": "\\n", "\r": "\\r" };
const BYTE_LIMIT = 0x100;

/** Fields that hold several lines by design (command output, an AI explanation or payload, the advisory text). */
const BLOCK_KEYS: ReadonlySet<string> = new Set(["advisory", "codeExample", "commandOutput", "explanation", "output", "payload"]);

function visible(char: string): string {
  const named = NAMED[char];
  if (named !== undefined) return named;
  const code = char.charCodeAt(0);
  return code < BYTE_LIMIT ? `\\x${code.toString(16).padStart(2, "0")}` : `\\u${code.toString(16).padStart(4, "0")}`;
}

/**
 * Breaks the two forms of GitHub Actions workflow commands: `::name::` at the start of a line (the runner ignores
 * leading spaces) and the older `##[name]`, which it finds anywhere in a line.
 */
function defuseCommands(text: string, lineStart: RegExp): string {
  return text.replace(lineStart, "$1\\::").replaceAll("##[", "##\\[");
}

/**
 * One line of untrusted text, made safe to print.
 *
 * @param text - Untrusted text
 * @returns The text with every control character (newline and tab included) shown escaped
 */
export function escapeControls(text: string): string {
  return defuseCommands(text.replace(UNSAFE, visible), /^(\s*)::/);
}

/**
 * Untrusted text of several lines: newlines (CRLF becomes LF) and tabs stay, every other control character is escaped.
 *
 * @param text - Untrusted text
 * @returns The text, safe to print
 */
export function escapeBlock(text: string): string {
  return defuseCommands(text.replace(/\r\n/g, "\n").replace(UNSAFE_IN_BLOCK, visible), /^([ \t]*)::/gm);
}

function sanitize(value: unknown, key: string): unknown {
  if (typeof value === "string") return BLOCK_KEYS.has(key) ? escapeBlock(value) : escapeControls(value);
  if (Array.isArray(value)) return value.map((item: unknown) => sanitize(item, key));
  if (typeof value !== "object" || value === null) return value;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [escapeControls(name), sanitize(item, name)]));
}

/**
 * A copy of a report, plan or result with every string made safe to print. Call it where human-readable output is
 * rendered; keep using the original for files, identity and machine-readable output.
 *
 * @param value - Plain data (objects, arrays, primitives); other objects are returned as they are
 * @returns The sanitised copy; the original is not changed
 */
export function sanitizeForDisplay<T>(value: T): T {
  return sanitize(value, "") as T;
}
