/** One TypeScript diagnostic read from `tsc --pretty false` output. */
export interface TscError {
  /** Project-relative path with `/`. */
  file: string;
  line: number;
  column: number;
  /** `TS7006`. */
  code: string;
  message: string;
  /** The raw line, kept so two runs can be compared. */
  raw: string;
}

const DIAGNOSTIC = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;

/**
 * Reads compiler diagnostics. Lines that are not a located error (a summary, a global error) are ignored.
 *
 * @param lines - `error TS` lines
 * @returns The parsed errors, in order, without duplicates
 */
export function parseTscErrors(lines: readonly string[]): TscError[] {
  const seen = new Set<string>();
  const out: TscError[] = [];
  for (const raw of lines) {
    const match = DIAGNOSTIC.exec(raw.trim());
    if (match === null) continue;
    const [, file, line, column, code, message] = match;
    if (file === undefined || line === undefined || column === undefined || code === undefined || message === undefined) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push({ file: file.replaceAll("\\", "/"), line: Number(line), column: Number(column), code, message, raw });
  }
  return out;
}

/**
 * Identity of an error that survives a one-line edit: the column and the line are dropped, so an annotation that moves
 * other code on the same line to the right does not make an old error look new.
 */
export function errorKey(error: Pick<TscError, "file" | "code" | "message">): string {
  return `${error.file}|${error.code}|${error.message}`;
}
