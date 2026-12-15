import { KIND_CODE, classifyCode } from "../../../utils/source-code-mask.js";

/** Folders whose files are shipped to a browser or a device: a hit on any path segment makes the file client-side. */
const CLIENT_DIRS: ReadonlySet<string> = new Set(["frontend", "client", "web", "public", "www", "mobile", "app-native", "ios", "android"]);

/** Extensions that only exist for UI code (JSX and TSX, single-file components). */
const CLIENT_EXTENSIONS: ReadonlySet<string> = new Set([".tsx", ".jsx", ".vue", ".svelte", ".astro"]);

/**
 * Packages only a UI or an app imports: React and React Native, Expo, Vue, Svelte, Solid, Preact and the Angular
 * browser packages. A package name or one of its sub-paths (`react/jsx-runtime`, `expo-secure-store`).
 */
const CLIENT_PACKAGE = /(?:from\s*|import\s*\(?\s*|require\(\s*)(['"])(?:react|react-dom|react-native|expo|expo-[\w-]+|vue|svelte|solid-js|preact|@angular\/(?:core|common|platform-browser|router|forms|animations|material|cdk))(?:\/[^'"]*)?\1/;

/** The directive that marks a React file as client code. */
const USE_CLIENT_DIRECTIVE = /^(['"])use client\1/;

/** Skips blank space, `//` lines and block comments at the start of `source`; returns where the first statement begins. */
function skipLeading(source: string): number {
  let i = 0;
  for (;;) {
    while (i < source.length && /\s/.test(source.charAt(i))) i += 1;
    if (source.startsWith("//", i)) {
      const end = source.indexOf("\n", i);
      if (end === -1) return source.length;
      i = end + 1;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) return source.length;
      i = end + 2;
    } else {
      return i;
    }
  }
}

/** True when `"use client"` is the first statement of the file, after comments and blank lines. */
function hasUseClient(source: string): boolean {
  return USE_CLIENT_DIRECTIVE.test(source.slice(skipLeading(source)));
}

/** Browser-only globals, written as an object being used (`window.x`, `document.cookie`, `localStorage.getItem`). */
const BROWSER_GLOBAL = /\b(?:window|document|localStorage|sessionStorage|navigator)\s*[.[]/;

/** Vite and Astro read client variables from here; the value ends up in the shipped bundle. */
const IMPORT_META_ENV = /\bimport\.meta\.env\b/;

/** `a/b/c.ts` -> the folders `a`, `b` (the file name itself is not a folder). */
function folderNames(file: string): string[] {
  return file.split("\\").join("/").split("/").slice(0, -1).map((part) => part.toLowerCase());
}

/** Only the characters that are code: strings and comments blanked out, so a word in a message or a comment is not a use. */
function codeOnly(source: string): string {
  const kinds = classifyCode(source);
  return [...source].map((ch, i) => (kinds[i] === KIND_CODE || ch === "\n" ? ch : " ")).join("");
}

/**
 * Why a file is treated as client-side code (shipped to a browser or an app), or `undefined` when nothing says so.
 * The test is deliberately generous: when a file might run in a browser it counts, and the issue stays manual.
 * Any ONE of these is enough:
 * - a UI extension: `.tsx`, `.jsx`, `.vue`, `.svelte`, `.astro`;
 * - a folder named `frontend`, `client`, `web`, `public`, `www`, `mobile`, `app-native`, `ios` or `android`;
 * - an import of React, React Native, Expo, Vue, Svelte, Solid, Preact or an Angular browser package;
 * - a `"use client"` directive;
 * - code that uses `window`, `document`, `localStorage`, `sessionStorage` or `navigator`, or `import.meta.env`.
 * A plain `.ts` or `.js` file of a server, a script or a config file with none of these stays fixable.
 *
 * @param file - Project-relative path, `/` or `\` separated
 * @param source - Full text of the file
 * @returns A short description of the evidence, for example `a .tsx file`
 */
export function clientSideEvidence(file: string, source: string): string | undefined {
  const posix = file.split("\\").join("/");
  const dot = posix.lastIndexOf(".");
  const extension = dot > posix.lastIndexOf("/") ? posix.slice(dot).toLowerCase() : "";
  if (CLIENT_EXTENSIONS.has(extension)) return `a ${extension} file`;
  const folder = folderNames(posix).find((name) => CLIENT_DIRS.has(name));
  if (folder !== undefined) return `a file in a "${folder}" folder`;
  if (hasUseClient(source)) return 'a file with the "use client" directive';
  if (CLIENT_PACKAGE.test(source)) return "a file that imports a UI or app framework (React, Vue, Svelte, Angular, Expo, ...)";
  const code = codeOnly(source);
  if (BROWSER_GLOBAL.test(code)) return "a file that uses browser globals (window, document, localStorage, ...)";
  return IMPORT_META_ENV.test(code) ? "a file that reads import.meta.env" : undefined;
}

/**
 * The reason a secret in `file` must stay manual because the file ships to a browser or an app, with the advice that
 * fits: an environment variable cannot protect it there. Never contains the value.
 *
 * @param file - Project-relative path
 * @param source - Full text of the file
 * @returns The reason for the `why:` line and the fix report, or `undefined` for code that is not client-side
 */
export function clientSideReason(file: string, source: string): string | undefined {
  const evidence = clientSideEvidence(file, source);
  if (evidence === undefined) return undefined;
  return `${file} is client-side code (${evidence}) that ships to browsers or apps: process.env is not defined there, and a key placed in a bundle can be read by anyone, so an environment variable cannot protect it. Move the call behind a server or API route that holds the key, then rotate this key`;
}
