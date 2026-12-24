/** Small readers of one expression or object literal, shared by the rules. */
import type { SourceView, Span } from "./source-view.js";

/** `text` as a literal inside a `RegExp`. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The span without surrounding white space. */
export function trimSpan(view: SourceView, span: Span): Span {
  const text = view.source.slice(span.start, span.end);
  const start = span.start + (text.length - text.trimStart().length);
  return { start, end: start + text.trim().length };
}

/** The pieces of a span between the separators that sit outside every bracket. */
export function splitTopLevel(view: SourceView, span: Span, separator: RegExp): Span[] {
  const parts: Span[] = [];
  let depth = 0;
  let from = span.start;
  for (let i = span.start; i < span.end; i++) {
    if (!view.isCode(i)) continue;
    const ch = view.source.charAt(i);
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (depth === 0) {
      const found = separator.exec(view.source.slice(i, i + 2));
      if (found?.index === 0) {
        parts.push({ start: from, end: i });
        from = i + found[0].length;
        i = from - 1;
      }
    }
  }
  parts.push({ start: from, end: span.end });
  return parts.map((part) => trimSpan(view, part)).filter((part) => part.end > part.start);
}

/** One property of an object literal. */
export interface Property {
  readonly name: string;
  /** The value; for a shorthand property, the name itself. */
  readonly value: Span;
  readonly index: number;
}

/**
 * The properties of the object literal in `span`.
 *
 * @returns The properties and whether the object spreads another one, or `undefined` when the span is not an object literal
 */
export function objectProperties(view: SourceView, span: Span): { properties: Property[]; spread: boolean } | undefined {
  const { start, end } = trimSpan(view, span);
  if (view.source.charAt(start) !== "{" || view.source.charAt(end - 1) !== "}") return undefined;
  const properties: Property[] = [];
  let spread = false;
  for (let part of splitTopLevel(view, { start: start + 1, end: end - 1 }, /,/)) {
    // Skip the comments in front of a property.
    while (part.start < part.end && !view.isCode(part.start) && !/["'`]/.test(view.source.charAt(part.start))) part = trimSpan(view, { start: part.start + 1, end: part.end });
    while (part.start < part.end && view.source.startsWith("//", part.start)) part = trimSpan(view, { start: part.start + 2, end: part.end });
    const text = view.source.slice(part.start, part.end);
    if (text.startsWith("...")) {
      spread = true;
      continue;
    }
    const keyed = /^(?:(["'])([\w$-]+)\1|([A-Za-z_$][\w$]*))\s*:\s*/.exec(text);
    const name = keyed?.[2] ?? keyed?.[3] ?? /^[A-Za-z_$][\w$]*/.exec(text)?.[0];
    if (name === undefined) continue;
    const value = keyed === null ? { start: part.start, end: part.start + name.length } : { start: part.start + keyed[0].length, end: part.end };
    properties.push({ name, value, index: part.start });
  }
  return { properties, spread };
}
