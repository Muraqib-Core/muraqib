/**
 * Text helpers for files that Windows tools write: Notepad and PowerShell 5 (`Out-File`, `>`) put a UTF-8 byte order
 * mark in front of the text, and `JSON.parse` rejects it ("Unexpected token").
 */

/**
 * Removes a leading byte order mark (U+FEFF).
 *
 * @param text - File content as read with the `utf-8` encoding
 * @returns The same text without the mark; any other text is returned unchanged
 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
