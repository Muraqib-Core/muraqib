/**
 * @file src/shared/ascii.ts
 * @description ASCII fallback for the emoji and box-drawing characters in the terminal report.
 *
 * A Windows console or a pipe that is not UTF-8 shows them as `?` or mojibake. The fallback replaces decorative
 * symbols only (box lines, emoji, check marks, arrows); letters of any language, Arabic included, are never touched.
 *
 * When it is on:
 * - `MURAQIB_ASCII=1` forces it on, `MURAQIB_ASCII=0` forces it off, on every platform.
 * - Otherwise it is on when the stream is not a terminal (piped or redirected) on win32, where a pipe is most often
 *   read through a legacy code page. On other platforms a pipe stays UTF-8 as before.
 * - It is never applied to machine-readable output (`--json`, `--sarif`, `--format`/`-f` json, sarif, csv or html, and
 *   the `agent`, `context` and `tool-schema` commands, which print JSON): converting a typographic quote inside a
 *   string would break the document.
 */

/** Environment variable that forces the fallback on (`1`) or off (`0`). */
export const ASCII_ENV = "MURAQIB_ASCII" as const;

const REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\u2571/g, "/"],
  [/\u2572/g, "\\"],
  [/[\u2550\u2500\u2501]/g, "-"],
  [/[\u2551\u2502\u2503]/g, "|"],
  // Every other box-drawing character is a corner or a junction, the rounded ones of `@clack/prompts` notes included.
  [/[\u2504-\u257F]/g, "+"],
  [/\u2705|\u2714\uFE0F?|\u2713/g, "[ok]"],
  [/\u274C|\u2716\uFE0F?|\u2717|\u274E/g, "[x]"],
  [/\u26A0\uFE0F?/g, "[!]"],
  [/\u{1F534}/gu, "(critical)"],
  [/\u{1F7E0}/gu, "(high)"],
  [/\u{1F7E1}/gu, "(warning)"],
  [/\u{1F535}/gu, "(info)"],
  [/\u{1F6A8}|\u{1F4A5}/gu, "[!!]"],
  [/\u2192/g, "->"],
  [/\u2022/g, "*"],
  // Geometric shapes mark the prompts of `@clack/prompts` (active, chosen, unchosen, spinner frames).
  [/[\u25C6\u25C7\u25C8\u25CF\u25FC]/g, "*"],
  [/[\u25CB\u25FB]/g, "o"],
  [/\u2139\uFE0F?/g, "(i)"],
  [/\u00B7/g, "-"],
  [/\u2191/g, "^"],
  [/\u2193/g, "v"],
  [/\u203A/g, ">"],
  [/\u2039/g, "<"],
  [/[\u2018\u2019]/g, "'"],
  [/[\u201C\u201D]/g, '"'],
  [/\u00D7/g, "x"],
  [/\u2026/g, "..."],
  [/[\u2013\u2014]/g, "-"],
  // A pictograph that starts a line is a bullet: drop it with all the spaces after it, keeping the indentation.
  [/^([ \t]*)[\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}][\uFE0F\u200D]*[ \t]*/gmu, "$1"],
  // Every other pictograph (and its variation selector / joiner) is decoration: drop it with the space after it.
  [/[\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}][\uFE0F\u200D]*[ \t]?/gu, ""],
  // Remaining geometric shapes and blocks, then the invisible joiners and keycap marks.
  [/[\u2580-\u25FF]/g, "#"],
  [/[\uFE0F\u20E3\u2028\u2029]/g, ""],
];

/** Replace decorative symbols with ASCII; any other text, whatever the language, is returned unchanged. */
export function toAscii(text: string): string {
  let out = text;
  for (const [pattern, replacement] of REPLACEMENTS) out = out.replace(pattern, replacement);
  return out;
}

/**
 * Whether a stream should get the ASCII fallback.
 *
 * @param stream - Where the text goes (only `isTTY` is read)
 * @param env - Environment (default `process.env`)
 * @param platform - Default `process.platform`; a parameter so tests can check win32 on Linux
 */
export function shouldUseAscii(
  stream: { isTTY?: boolean | undefined },
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  const forced = env[ASCII_ENV]?.trim();
  if (forced === "1") return true;
  if (forced === "0") return false;
  return platform === "win32" && stream.isTTY !== true;
}

/** Output formats that are data: every character must stay as it is. */
const DATA_FORMAT = /^(?:json|sarif|csv|html)$/;
/** Commands that print JSON without being asked to. */
const JSON_COMMANDS: ReadonlySet<string> = new Set(["agent", "context", "tool-schema"]);
/** Flags whose next argument is a path, which may be named like a command. */
const PATH_FLAGS: ReadonlySet<string> = new Set(["-p", "--project", "--path", "-o", "--output"]);

/** True when the arguments ask for machine-readable output, which must keep every character as it is. */
export function wantsMachineOutput(args: readonly string[]): boolean {
  return args.some((a, i) => {
    if (a === "--json" || a === "--sarif") return true;
    if (a === "--format" || a === "-f") return DATA_FORMAT.test(args[i + 1] ?? "");
    if (a.startsWith("--format=")) return DATA_FORMAT.test(a.slice("--format=".length));
    return JSON_COMMANDS.has(a) && !PATH_FLAGS.has(args[i - 1] ?? "");
  });
}

const PATCHED = new WeakSet<object>();

type WriteFn = (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;

/**
 * Make `process.stdout` and `process.stderr` convert their text with {@link toAscii} when {@link shouldUseAscii} says so.
 * Call once at the start of a CLI. Does nothing for machine-readable output.
 *
 * @returns The streams that were patched, for tests
 */
export function installAsciiOutput(args: readonly string[], env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Array<"stdout" | "stderr"> {
  if (wantsMachineOutput(args)) return [];
  const patched: Array<"stdout" | "stderr"> = [];
  for (const name of ["stdout", "stderr"] as const) {
    const stream = process[name];
    if (PATCHED.has(stream) || !shouldUseAscii(stream, env, platform)) continue;
    PATCHED.add(stream);
    const original = stream.write.bind(stream) as WriteFn;
    stream.write = (chunk: string | Uint8Array, ...rest: unknown[]): boolean =>
      original(typeof chunk === "string" ? toAscii(chunk) : chunk, ...rest);
    patched.push(name);
  }
  return patched;
}
