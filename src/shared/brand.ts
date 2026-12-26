/**
 * @file src/shared/brand.ts
 * @description The Muraqib identity, shared by the HTML report and the terminal output.
 */

/** Brand colours, the same as `docs/assets/`. */
export const BRAND = {
  ink: "#f2f2f2",
  muted: "#a1a1aa",
  background: "#0e0e10",
  surface: "#151517",
  line: "#2a2a2e",
  gold: "#E7A141",
  goldPale: "#f6cf94",
  critical: "#ff6b61",
  error: "#f08a4b",
  warning: "#f6cf94",
  info: "#7aa7ff",
  ok: "#6fbf73",
} as const;

/**
 * The mark (an eye between code brackets) in two terminal lines: left bracket, iris, right bracket per line.
 * Kept in parts so a colour terminal can paint the iris gold; `toAscii` turns it into `/ ### \\`.
 */
export const TERMINAL_MARK: ReadonlyArray<readonly [string, string, string]> = [
  ["\u2571 ", "\u259f\u2588\u2599", " \u2572"],
  ["\u2572 ", "\u259c\u2588\u259b", " \u2571"],
];
