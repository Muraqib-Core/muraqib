import { redactText } from "../explain/redact.js";

/**
 * Redacts every string in a JSON-like value. Used on everything that goes to the model or into a trace.
 *
 * @param value - Any JSON-like value
 * @param secrets - Exact values that must never appear (the API key)
 * @returns A redacted copy
 */
export function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactDeep(item, secrets)]));
}
