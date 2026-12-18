/** Line ending a text file uses: CRLF when it has any, else LF. */
export function eolOf(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/**
 * The indentation unit of a JSON-like text: the leading white space of its first indented line, or
 * `undefined` when no line is indented (a single-line or flat file), so the caller can refuse to guess.
 */
export function indentOf(text: string): string | undefined {
  return /^[ \t]+(?=\S)/m.exec(text)?.[0];
}
