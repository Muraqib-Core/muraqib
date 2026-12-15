/**
 * Maps character offsets to 1-based line numbers without re-reading the text for every lookup.
 */

/** A function from a character offset in the indexed text to its 1-based line number. */
export type LineLocator = (offset: number) => number;

/** Offsets of every `\n` in `content`, ascending. A `\r\n` ends its line at the `\n`; a lone `\r` is not a line break. */
function newlineOffsets(content: string): number[] {
  return Array.from(content.matchAll(/\n/g), (match) => match.index);
}

/** How many entries of the ascending `sorted` list are below `offset`, searched in `[low, high)`. */
function countBelow(sorted: readonly number[], offset: number, low: number, high: number): number {
  if (low >= high) return low;
  const middle = (low + high) >>> 1;
  return (sorted[middle] as number) < offset ? countBelow(sorted, offset, middle + 1, high) : countBelow(sorted, offset, low, middle);
}

/**
 * Builds a line table for `content` once (O(n)) and answers each lookup by binary search (O(log lines)).
 * It gives the same answer as `content.slice(0, offset).split("\n").length`, which costs O(n) per call.
 *
 * @example
 * ```typescript
 * const lineAt = createLineLocator("a\nb\r\nc");
 * lineAt(0); // 1
 * lineAt(2); // 2
 * lineAt(5); // 3
 * ```
 * @param content - The text the offsets point into
 * @returns A lookup from offset to 1-based line number; an offset past the end maps to the last line
 */
export function createLineLocator(content: string): LineLocator {
  const newlines = newlineOffsets(content);
  // The newlines before `offset` are the lines that ended before it, so the line it is on comes next.
  return (offset) => countBelow(newlines, offset, 0, newlines.length) + 1;
}

/**
 * Like {@link createLineLocator}, but the table is only built on the first lookup, so a file that never needs a
 * line number costs nothing.
 *
 * @param content - The text the offsets point into
 * @returns A lookup from offset to 1-based line number
 */
export function createLazyLineLocator(content: string): LineLocator {
  let locator: LineLocator | undefined;
  return (offset) => {
    locator ??= createLineLocator(content);
    return locator(offset);
  };
}
