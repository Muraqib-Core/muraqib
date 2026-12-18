import { FORBIDDEN_IN_REPLACEMENT, MAX_INSERTED_CHARS } from "./config.js";

/** The characters of `text` that are not white space. */
function solid(text: string): string {
  return text.replace(/\s+/g, "");
}

/** True when every character of `part` appears in `whole` in the same order (not necessarily next to each other). */
function isSubsequence(part: string, whole: string): boolean {
  let at = 0;
  for (const ch of whole) if (ch === part[at]) at += 1;
  return at === part.length;
}

/**
 * Decides whether a model's replacement line is acceptable. The line must be the original with text INSERTED (a type
 * annotation, a return type): nothing of the original may be removed, reordered or rewritten, so the program cannot
 * change meaning. It must also stay small, be one line, and contain none of the texts in {@link FORBIDDEN_IN_REPLACEMENT}
 * (`any`, `as any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, ...). This is a filter, not the proof: a patch is
 * only kept after `tsc` and the project's tests pass.
 *
 * @param original - The line as it is in the file
 * @param replacement - The line the model returned
 * @returns The reason it is refused, or `undefined` when it may be tried
 */
export function replacementProblem(original: string, replacement: string): string | undefined {
  if (/[\r\n]/.test(replacement)) return "the replacement is not a single line";
  for (const { name, pattern } of FORBIDDEN_IN_REPLACEMENT) {
    if (pattern.test(replacement)) return `the replacement contains ${name}`;
  }
  if (replacement === original) return "the replacement is the same line";
  if (!isSubsequence(solid(original), solid(replacement))) return "the replacement changes code that is not a type annotation";
  if (solid(replacement).length - solid(original).length > MAX_INSERTED_CHARS) return `the replacement adds more than ${MAX_INSERTED_CHARS} characters`;
  return undefined;
}
