/**
 * Everything that limits what `--ai-fix` can send or accept lives here, in one place, so the notice, the docs and the
 * tests all name the same numbers.
 */

/** Most compiler errors sent in one request; the rest stay for a person (and are said so). */
export const MAX_ERRORS = 10;
/** Lines of code sent on each side of an error line. */
export const CONTEXT_LINES = 3;
/** A longer line is cut at this many characters, and an error on such a line is not sent at all (the model could not return it whole). */
export const MAX_LINE_CHARS = 200;
/** Longest compiler message sent per error. */
export const MAX_MESSAGE_CHARS = 300;
/** The whole prompt (instructions and snippets) never exceeds this many characters; errors that do not fit are left out. */
export const MAX_PAYLOAD_CHARS = 12_000;
/** Most characters a replacement line may add to the line it replaces. */
export const MAX_INSERTED_CHARS = 80;
/** Only these files are ever read for a snippet. `.d.ts` files, `.env` files and everything else are never sent. */
export const SENDABLE_FILE = /\.(?:[cm]?ts|tsx)$/i;
/** Marker of a declaration file. */
export const DECLARATION_FILE = /\.d\.[cm]?ts$/i;

/** Texts a replacement must not contain: they would hide an error instead of typing the code. */
export const FORBIDDEN_IN_REPLACEMENT: readonly { name: string; pattern: RegExp }[] = [
  { name: "any", pattern: /\bany\b/ },
  { name: "@ts-ignore", pattern: /@ts-ignore/ },
  { name: "@ts-expect-error", pattern: /@ts-expect-error/ },
  { name: "@ts-nocheck", pattern: /@ts-nocheck/ },
  { name: "eslint-disable", pattern: /eslint-disable/ },
  { name: "a type assertion to any (as any)", pattern: /\bas\s+any\b/ },
  { name: "a dynamic import or require", pattern: /\b(?:import|require)\s*\(/ },
  { name: "a template literal", pattern: /`/ },
];
