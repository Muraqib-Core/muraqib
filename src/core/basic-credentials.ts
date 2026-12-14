/**
 * Helpers for HTTP Basic credentials found in source text: the `user:password` pair, and the base64 form
 * that goes into an `Authorization: Basic ...` header. Pure and cheap: no I/O, and the longest value that is
 * ever decoded is {@link MAX_BASIC_DECODE_CHARS} characters.
 */

/** A decoded or quoted `user:password` pair. */
export interface CredentialPair {
  user: string;
  password: string;
}

/** Longest base64 value that is decoded; anything longer is not a header credential. */
export const MAX_BASIC_DECODE_CHARS = 512;

/** Shortest base64 run after `Basic` that is looked at: below it, words such as `Basic auth` are far more common than credentials. */
export const MIN_BASIC_TOKEN_LENGTH = 12;

/** A control character (C0 range or DEL): a credential is printable text. */
const hasControlCharacter = (text: string): boolean => [...text].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);

/**
 * Splits `user:password` at its first colon. Both sides must be non-empty and the text printable
 * (a password may contain further colons; a user name cannot).
 *
 * @param text - Candidate `user:password` text
 * @returns The pair, or `undefined` when the text is not one
 */
export function parseCredentialPair(text: string): CredentialPair | undefined {
  const colon = text.indexOf(":");
  if (colon <= 0 || colon === text.length - 1) return undefined;
  if (hasControlCharacter(text) || text.includes("\uFFFD") || /\s/.test(text.slice(0, colon))) return undefined;
  return { user: text.slice(0, colon), password: text.slice(colon + 1) };
}

/**
 * Decodes the base64 value of a Basic header. It only counts when the value is exactly the base64 of printable
 * UTF-8 text shaped like `user:password`: prose such as `Authentication` or `InvalidBase64` fails here.
 *
 * @param encoded - The base64 text after `Basic`
 * @returns The pair, or `undefined` when the value is not a Basic credential
 */
export function decodeBasicCredentials(encoded: string): CredentialPair | undefined {
  if (encoded.length > MAX_BASIC_DECODE_CHARS) return undefined;
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64").replace(/=+$/, "") !== encoded.replace(/=+$/, "")) return undefined;
  return parseCredentialPair(bytes.toString("utf8"));
}
