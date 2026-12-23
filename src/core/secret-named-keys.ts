/**
 * Names that can only hold key material (`cryptoKey`, `zapApiKey`, `cookieSecret`) and what a committed value of such
 * a name looks like. The name carries most of the evidence here, so the value may be shorter or wordier than the one
 * the generic secret-named rule asks for. Pure: no I/O.
 */
import { shannonEntropy, tokenizeKey } from "./secret-values.js";

/** The word before a final `key` (`cryptoKey`, `zapApiKey`). */
const KEY_QUALIFIERS: ReadonlySet<string> = new Set([
  "API", "CRYPTO", "CRYPT", "CIPHER", "ENCRYPT", "ENCRYPTION", "DECRYPTION", "SIGNING", "PRIVATE", "SECRET",
  "ACCESS", "MASTER", "JWT", "AUTH", "HMAC",
]);
/** The word before a final `secret` (`cookieSecret`, `clientSecret`). */
const SECRET_QUALIFIERS: ReadonlySet<string> = new Set([
  "COOKIE", "SESSION", "CLIENT", "JWT", "APP", "API", "AUTH", "CONSUMER", "TOKEN", "SIGNING",
]);
/** Single-word spellings of the same names. */
const COMPOUND_NAMES: ReadonlySet<string> = new Set(["APIKEY", "APISECRET", "SECRETKEY", "PRIVATEKEY", "CRYPTOKEY"]);

/** Shortest random-looking key. */
const MIN_RANDOM_LENGTH = 16;
/** Shannon entropy (bits per character) below which a value reads as repetition. */
const MIN_RANDOM_ENTROPY = 3.5;
/** An unbroken run of this many characters mixing letters and digits is generated, not written. */
const MIXED_RUN = /(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{12,}/;
/** Shortest hand-written phrase (`a_secure_key_for_crypto_here`) and the number of words that makes it one. */
const MIN_PHRASE_LENGTH = 20;
const MIN_PHRASE_WORDS = 4;
/** Lower-case or mixed-case words joined by `_` or `-`. */
const PHRASE = /^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)+$/;
/** An environment-variable name (`REACT_APP_API_KEY`), not its value. */
const CONSTANT_NAME = /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/;
/** The value names a place that holds a key (`user-api-key-storage-slot`). */
const PLACE_NAME = /storage|header|cache/i;

/**
 * Whether a name says its value is key material.
 *
 * @param name - Variable or property name
 * @returns True when the name ends in a qualified `key` or `secret`
 */
export function isKeyMaterialName(name: string): boolean {
  const words = tokenizeKey(name);
  const last = words[words.length - 1] ?? "";
  const before = words[words.length - 2] ?? "";
  if (COMPOUND_NAMES.has(last)) return true;
  return (last === "KEY" && KEY_QUALIFIERS.has(before)) || (last === "SECRET" && SECRET_QUALIFIERS.has(before));
}

/**
 * Whether the value of a key-material name is a committed key: a generated token, or a hand-written phrase.
 * Samples, placeholders, URLs and paths are judged by the caller.
 *
 * @param value - Quoted value
 * @returns True when the value reads as a key
 */
export function looksLikeNamedKeyValue(value: string): boolean {
  if (value.length < MIN_RANDOM_LENGTH || /\s/.test(value) || CONSTANT_NAME.test(value)) return false;
  if (MIXED_RUN.test(value)) return shannonEntropy(value) >= MIN_RANDOM_ENTROPY;
  return value.length >= MIN_PHRASE_LENGTH && PHRASE.test(value) && value.split(/[_-]/).length >= MIN_PHRASE_WORDS && !PLACE_NAME.test(value);
}
