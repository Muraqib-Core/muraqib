import { toPosixPath } from "./muraqib-ignore.js";

/**
 * Per-rule file extensions. A rule is written and tested against TypeScript (`.ts`); it is switched on for
 * another extension only after a trial on real projects showed that its false positives there stay at or
 * below 10%. A rule that lists no extensions runs on `.ts` files only.
 */

/** Every JavaScript and TypeScript extension that counts as project source (without the dot). */
export const SOURCE_EXTENSIONS: readonly string[] = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];

/** The extensions every rule supports unless it says otherwise. */
export const DEFAULT_RULE_EXTENSIONS: readonly string[] = ["ts"];

/**
 * The extension of a path, lower-case and without the dot. Backslash (Windows) paths work like POSIX ones.
 *
 * @param file - Project-relative or absolute path
 * @returns `"tsx"` for `src\\App.TSX`, `""` for a file without an extension
 */
export function extensionOf(file: string): string {
  const posix = toPosixPath(file);
  const base = posix.slice(posix.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

/**
 * Whether a rule that is enabled on `extensions` applies to `file`.
 *
 * @param extensions - The rule's allow-list; `undefined` means `.ts` only
 * @param file - Project-relative or absolute path (either separator)
 * @returns `true` when the file's extension is on the list
 */
export function ruleAppliesTo(extensions: readonly string[] | undefined, file: string): boolean {
  return (extensions ?? DEFAULT_RULE_EXTENSIONS).includes(extensionOf(file));
}

/**
 * Every extension that at least one rule needs, in first-seen order and without repeats: the extensions a
 * guard has to read from disk.
 *
 * @param lists - Each rule's allow-list (`undefined` means `.ts` only)
 * @returns The union, always containing `ts`
 */
export function extensionsToScan(lists: Iterable<readonly string[] | undefined>): string[] {
  const union = new Set<string>(DEFAULT_RULE_EXTENSIONS);
  for (const list of lists) for (const extension of list ?? DEFAULT_RULE_EXTENSIONS) union.add(extension);
  return [...union];
}
