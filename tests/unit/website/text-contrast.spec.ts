import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

/** WCAG AA contrast ratio for small text. */
const AA = 4.5;

type Rgb = readonly [number, number, number];

const css = fs.readFileSync(path.resolve(__dirname, "../../../website/src/index.css"), "utf-8");

function token(name: string): string {
  const value = new RegExp(`--color-${name}:\\s*([^;]+);`).exec(css)?.[1];
  if (value === undefined) throw new Error(`--color-${name} is not defined in website/src/index.css`);
  return value.trim();
}

function hex(value: string): Rgb {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Not a six-digit hex colour: ${value}`);
  const at = (start: number): number => Number.parseInt(value.slice(start, start + 2), 16);
  return [at(1), at(3), at(5)];
}

function over(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const mix = (a: number, b: number): number => a * alpha + b * (1 - alpha);
  return [mix(top[0], bottom[0]), mix(top[1], bottom[1]), mix(top[2], bottom[2])];
}

function luminance(color: Rgb): number {
  const linear = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(color[0]) + 0.7152 * linear(color[1]) + 0.0722 * linear(color[2]);
}

function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `--color-accent-tint` (a translucent green) painted on a solid token. */
function tintOn(background: string): Rgb {
  const parts = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(token("accent-tint"));
  if (!parts) throw new Error("--color-accent-tint is not an rgb(r g b / a) colour");
  return over([Number(parts[1]), Number(parts[2]), Number(parts[3])], Number(parts[4]), hex(token(background)));
}

const WHITE: Rgb = [255, 255, 255];

/** Text and background pairs the pages use; the hover and selected states are easy to miss when a colour changes. */
const PAIRS: readonly (readonly [string, string, () => Rgb])[] = [
  ["muted text on the page", "tertiary", () => hex(token("page"))],
  ["muted text on a card", "tertiary", () => hex(token("surface"))],
  ["muted text in the selected search result", "tertiary", () => tintOn("surface")],
  ["selected search result", "accent-ink", () => tintOn("surface")],
  ["primary button", "on-accent", () => hex(token("accent"))],
  ["primary button under the pointer", "on-accent", () => hex(token("accent-hover"))],
  ["dim terminal text", "term-dim", () => hex(token("term"))],
  ["inactive terminal tab", "term-dim", () => over(WHITE, 0.1, hex(token("term-bar")))],
];

describe("website text contrast", () => {
  test.each(PAIRS)("%s reaches WCAG AA", (_name, foreground, background) => {
    expect(contrast(hex(token(foreground)), background())).toBeGreaterThanOrEqual(AA);
  });
});
