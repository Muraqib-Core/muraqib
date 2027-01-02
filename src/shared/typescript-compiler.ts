/**
 * The only way into the TypeScript compiler. Everything under `src/` takes the API, and its types, from here, so a
 * change of compiler API (TypeScript 7.1 moved it out of `require("typescript")`) has one place to start from. See
 * `docs/decisions/stay-on-typescript-6.md`.
 *
 * The compiler is always Muraqib's own `typescript` dependency, resolved from this file. Nothing is ever imported or
 * required from the audited project: its `node_modules/typescript` is code of that project, and loading it would run
 * that code during an audit.
 */
import { createRequire } from "node:module";
import { dirname } from "node:path";
import type ts from "typescript";

export type { ts };

/** The compiler API object. */
export type TypeScriptCompiler = typeof ts;

/** Exists only in the esbuild bundle of the editor extension, which has no `node_modules` (`extension/scripts/bundle.mjs`). */
declare const muraqibBundledTypeScript: (() => TypeScriptCompiler) | undefined;

const ownRequire = createRequire(import.meta.url);

/**
 * Loads the compiler on first use, not at start-up: it takes about 0.2 s and 50 MB, and most runs do not need it.
 *
 * @returns The compiler API
 * @throws When Muraqib's installation is broken
 */
export function loadTypeScript(): TypeScriptCompiler {
  if (typeof muraqibBundledTypeScript === "function") return muraqibBundledTypeScript();
  return ownRequire("typescript") as TypeScriptCompiler;
}

/**
 * @returns The folder of Muraqib's own `typescript` package (for `eval`, which links it into its sample projects)
 * @throws When the package is not installed
 */
export function typeScriptPackageDir(): string {
  return dirname(ownRequire.resolve("typescript/package.json"));
}
