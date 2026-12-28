/**
 * Text from the audited project, made safe to hand to a model: no control or bidi characters, and bounded.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;
const MAX_TEXT = 500;

/** Longest text a tool returns; larger results carry fewer items. */
export const CHARACTER_LIMIT = 25_000;

/**
 * Cleans every string in a JSON-like value.
 *
 * @param value - Any part of a report
 * @returns The same shape with cleaned strings
 */
export function clean<T>(value: T): T {
  if (typeof value === "string") {
    const text = value.replace(UNSAFE, " ");
    return (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text) as T;
  }
  if (Array.isArray(value)) return value.map((v: unknown) => clean(v)) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), clean(v)])) as T;
  }
  return value;
}
