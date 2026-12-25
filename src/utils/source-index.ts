/**
 * Lookups over one (masked) source file that are asked for again and again while it is judged. Reading the file from
 * the start, or up to the end, for every line or finding makes an audit quadratic in the size of the file, so each
 * table here is built once per file and only the most recent file is kept.
 */

/** Where every `(` closes and every `)` opens, `-1` for any other character and for an unbalanced parenthesis. */
export interface ParenTable {
  closeOf: Int32Array;
  openOf: Int32Array;
}

/**
 * A value built from `source` once, for as long as the same source is asked about.
 *
 * @param build - Builds the value from a source
 * @returns The cached lookup
 */
export function oncePerSource<T>(build: (source: string) => T): (source: string) => T {
  let last: { source: string; value: T } | undefined;
  return (source) => {
    if (last?.source !== source) last = { source, value: build(source) };
    return last.value;
  };
}

/**
 * Like {@link oncePerSource}, for a question about the source that also has a key (a name, an offset).
 *
 * @param compute - Answers the question
 * @returns The cached lookup
 */
export function memoPerSource<K, T>(compute: (source: string, key: K) => T): (source: string, key: K) => T {
  const answers = oncePerSource(() => new Map<K, T>());
  return (source, key) => {
    const known = answers(source);
    if (!known.has(key)) known.set(key, compute(source, key));
    return known.get(key) as T;
  };
}

/** The parenthesis pairs of `source`. */
export const parenTable = oncePerSource((source): ParenTable => {
  const closeOf = new Int32Array(source.length).fill(-1);
  const openOf = new Int32Array(source.length).fill(-1);
  const open: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source.charAt(i);
    if (ch === "(") open.push(i);
    else if (ch === ")") {
      const start = open.pop();
      if (start === undefined) continue;
      closeOf[start] = i;
      openOf[i] = start;
    }
  }
  return { closeOf, openOf };
});

/** The brackets of one source that are still open at a given offset. */
export interface OpenBrackets {
  /** Offset of the latest opener still open before `offset`, or -1. */
  innermost: (offset: number) => number;
  /** Offset of the opener around the one at `open`, or -1. */
  outer: (open: number) => number;
}

/** Any character of `closers` closes the latest opener, whatever its shape, as a backwards walk that only counts would. */
function indexBrackets(source: string, openers: string, closers: string): OpenBrackets {
  const at: number[] = [];
  const latest: number[] = [];
  const outer = new Int32Array(source.length).fill(-1);
  let top = -1;
  for (let i = 0; i < source.length; i++) {
    const ch = source.charAt(i);
    if (openers.includes(ch)) {
      outer[i] = top;
      top = i;
    } else if (closers.includes(ch)) {
      if (top !== -1) top = outer[top] ?? -1;
    } else continue;
    at.push(i);
    latest.push(top);
  }
  return {
    innermost: (offset) => {
      let low = 0;
      let high = at.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if ((at[middle] as number) < offset) low = middle + 1;
        else high = middle;
      }
      return low === 0 ? -1 : (latest[low - 1] as number);
    },
    outer: (open) => outer[open] ?? -1,
  };
}

/** The `{` of a source. */
export const braces = oncePerSource((source) => indexBrackets(source, "{", "}"));

/** The `(`, `[` and `{` of a source, matched together. */
export const anyBrackets = oncePerSource((source) => indexBrackets(source, "([{", ")]}"));

/**
 * The first answer found on the braces around an offset, innermost first. Each brace is judged once per source, so
 * thousands of statements inside thousands of blocks stay linear.
 *
 * @param judge - What one `{` says, or `undefined` when the braces around it decide
 * @returns The lookup
 */
export function fromEnclosingBraces<T>(judge: (source: string, brace: number) => T | undefined): (source: string, offset: number) => T | undefined {
  const answers = oncePerSource(() => new Map<number, T | undefined>());
  return (source, offset) => {
    const known = answers(source);
    const open = braces(source);
    const unanswered: number[] = [];
    let found: T | undefined;
    for (let brace = open.innermost(offset); brace !== -1; brace = open.outer(brace)) {
      if (known.has(brace)) {
        found = known.get(brace);
        break;
      }
      unanswered.push(brace);
      found = judge(source, brace);
      if (found !== undefined) break;
    }
    for (const brace of unanswered) known.set(brace, found);
    return found;
  };
}
