/**
 * Drops import cycles that only exist in types.
 *
 * The import graph counts every `import { X } from "./x"` as an edge, but TypeScript erases an import whose
 * bindings are used only as types, so such an edge does not exist at runtime. For each candidate cycle the
 * importing files are transpiled the way `tsc` would (`ts.transpileModule`, with the compiler options of the
 * audited project's tsconfig) and the cycle is dropped when at least one of its edges is gone from the output.
 *
 * The compiler is always Muraqib's own `typescript` dependency. Nothing is ever imported or required from the audited
 * project: its `node_modules/typescript` is code of that project, and loading it would run that code during an audit.
 * The project's tsconfig files are only read and parsed as JSON (`extends` chain included), never executed.
 * The filter only ever removes cycles; it cannot add one.
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { maskLiteralsAndComments } from "../../utils/code-mask.js";
import { blankJsxText } from "../../utils/jsx-text.js";
import { extractImportSpecifiers } from "./import-graph.js";

/** The few members of the TypeScript compiler API that are used here (declared locally: no type dependency). */
export interface TypeScriptApi {
  transpileModule(
    input: string,
    options: { fileName?: string; compilerOptions?: Record<string, unknown>; reportDiagnostics?: boolean }
  ): { outputText: string };
  readConfigFile(fileName: string, readFile: (file: string) => string | undefined): { config?: unknown; error?: unknown };
  parseJsonConfigFileContent(
    json: unknown,
    host: unknown,
    basePath: string,
    existingOptions?: Record<string, unknown>,
    configFileName?: string
  ): { options: Record<string, unknown>; errors: ReadonlyArray<{ code: number }> };
  sys: { readFile(file: string): string | undefined } & Record<string, unknown>;
  ModuleKind: Record<string, number>;
  ScriptTarget: Record<string, number>;
  JsxEmit: Record<string, number>;
}

/** The file a cycle node stands for. */
export interface CycleFile {
  /** Absolute path. */
  path: string;
  content: string;
}

export interface TypeOnlyFilterInput {
  cycles: readonly string[][];
  projectRoot: string;
  /** The file behind a graph node (a project-relative posix path). */
  fileOf: (node: string) => CycleFile | undefined;
  /** The graph node that `specifier`, written in `from`, points to. */
  resolveTarget: (from: CycleFile, specifier: string) => string | undefined;
  /** Replaces {@link loadBundledTypeScript} (tests only). It is never given anything from the audited project. */
  loadTypeScript?: () => TypeScriptApi | undefined;
}

export interface TypeOnlyFilterResult {
  /** Cycles that still exist at runtime, or could not be judged. */
  cycles: string[][];
  /** How many cycles were dropped because one of their edges is erased by TypeScript. */
  dropped: number;
  /** `true` when cycles were found but the bundled `typescript` could not be loaded, so nothing was filtered. */
  skipped: boolean;
}

/**
 * Only TypeScript sources are compiled by `tsc`; for any other file every import is assumed to run.
 * Accepts "src/a.ts" and "B.TSX"; rejects "src/a.js" and "a.d.ts.map".
 * Tester: https://regex101.com/?regex=%5C.(%3F%3Ats%7Ctsx%7Cmts%7Ccts)%24&flags=i
 */
const TYPESCRIPT_FILE = /\.(?:ts|tsx|mts|cts)$/i;
/**
 * A decorator use in masked code (comments and strings blanked): accepts "@Injectable()" and "  @Module({"; rejects
 * "user@example" and "a @ b".
 * Tester: https://regex101.com/?regex=(%3F%3C!%5B%5Cw%24%5D)%40%5B%5Cw%24%5D
 */
const DECORATOR = /(?<![\w$])@[\w$]/;
/**
 * JSX files, where the `jsx` option matters: accepts "App.tsx" and "x.jsx"; rejects "app.ts".
 * Tester: https://regex101.com/?regex=%5C.(%3F%3Atsx%7Cjsx)%24&flags=i
 */
const JSX_FILE = /\.(?:tsx|jsx)$/i;
/**
 * Config errors that leave the other options readable. "No inputs were found" (18003) is expected, because the file list
 * is not read here. An unknown option (5023, 5025) or option value (6046) is what a newer TypeScript than Muraqib's
 * accepts, such as `"target": "es2026"` of TypeScript 7: giving the file up for it would lose `verbatimModuleSyntax`
 * and hide cycles that exist at runtime.
 */
const HARMLESS_CONFIG_ERRORS: ReadonlySet<number> = new Set([18003, 5023, 5025, 6046]);

/** Exists only in the esbuild bundle of the editor extension, which has no `node_modules` (`extension/scripts/bundle.mjs`). */
declare const muraqibBundledTypeScript: (() => TypeScriptApi) | undefined;

/**
 * Loads Muraqib's own `typescript` dependency, resolved from this file and never from the audited project. It is loaded
 * on first use because the compiler is large.
 *
 * @returns The compiler API, or `undefined` when Muraqib's installation is broken
 */
export function loadBundledTypeScript(): TypeScriptApi | undefined {
  try {
    if (typeof muraqibBundledTypeScript === "function") return muraqibBundledTypeScript();
    return createRequire(import.meta.url)("typescript") as TypeScriptApi;
  } catch {
    return undefined;
  }
}

/** The compiler options that change which imports survive compilation. */
const RELEVANT_OPTIONS = [
  "verbatimModuleSyntax",
  "importsNotUsedAsValues",
  "preserveValueImports",
  "experimentalDecorators",
  "emitDecoratorMetadata",
  "jsx",
  "jsxFactory",
  "jsxFragmentFactory",
  "jsxImportSource",
] as const;

/** Finds the nearest `tsconfig.json` from a folder up to the project root. */
function nearestTsconfig(dir: string, root: string): string | undefined {
  const candidate = path.join(dir, "tsconfig.json");
  if (fs.existsSync(candidate)) return candidate;
  const parent = path.dirname(dir);
  return dir === root || parent === dir || !parent.startsWith(root) ? undefined : nearestTsconfig(parent, root);
}

/** Reads the relevant options of one tsconfig, `extends` chain included; `undefined` when it cannot be read. */
function readProjectOptions(ts: TypeScriptApi, configPath: string): Record<string, unknown> | undefined {
  try {
    const read = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
    if (read.error !== undefined || read.config === undefined) return undefined;
    const host = { ...ts.sys, readDirectory: (): string[] => [], useCaseSensitiveFileNames: true };
    const parsed = ts.parseJsonConfigFileContent(read.config, host, path.dirname(configPath), undefined, configPath);
    if (parsed.errors.some((error) => !HARMLESS_CONFIG_ERRORS.has(error.code))) return undefined;
    return Object.fromEntries(
      RELEVANT_OPTIONS.filter((key) => parsed.options[key] !== undefined).map((key) => [key, parsed.options[key]])
    );
  } catch {
    return undefined;
  }
}

/**
 * Drops every cycle in which at least one edge is erased when the importing file is compiled.
 * An edge is judged runtime whenever it cannot be judged (not a TypeScript file, a transpile error).
 */
export function dropTypeOnlyCycles(input: TypeOnlyFilterInput): TypeOnlyFilterResult {
  const involvesTypeScript = input.cycles.some((cycle) => cycle.some((node) => TYPESCRIPT_FILE.test(node)));
  // Cycles made only of JavaScript files have nothing to erase, so there is nothing to skip either.
  if (!involvesTypeScript) return { cycles: input.cycles.map((cycle) => [...cycle]), dropped: 0, skipped: false };
  const ts = (input.loadTypeScript ?? loadBundledTypeScript)();
  if (ts === undefined) return { cycles: input.cycles.map((cycle) => [...cycle]), dropped: 0, skipped: true };

  const configOptions = new Map<string, Record<string, unknown> | undefined>();
  const optionsFor = (file: CycleFile): Record<string, unknown> => {
    const configPath = nearestTsconfig(path.dirname(file.path), input.projectRoot);
    if (configPath !== undefined) {
      if (!configOptions.has(configPath)) configOptions.set(configPath, readProjectOptions(ts, configPath));
      const options = configOptions.get(configPath);
      if (options !== undefined) return options;
    }
    // No readable tsconfig: assume nothing, except that decorated code may keep the imports its metadata names.
    return DECORATOR.test(maskLiteralsAndComments(file.content))
      ? { experimentalDecorators: true, emitDecoratorMetadata: true }
      : {};
  };

  const runtimeTargets = new Map<string, ReadonlySet<string> | undefined>();
  const targetsOf = (node: string): ReadonlySet<string> | undefined => {
    if (runtimeTargets.has(node)) return runtimeTargets.get(node);
    let targets: Set<string> | undefined;
    const file = input.fileOf(node);
    if (file !== undefined && TYPESCRIPT_FILE.test(file.path)) {
      try {
        const compilerOptions = {
          ...optionsFor(file),
          module: ts.ModuleKind["ESNext"],
          target: ts.ScriptTarget["ES2022"],
          ...(JSX_FILE.test(file.path) ? { jsx: ts.JsxEmit["Preserve"] } : {}),
        };
        const { outputText } = ts.transpileModule(file.content, { fileName: file.path, compilerOptions, reportDiagnostics: false });
        targets = new Set(
          extractImportSpecifiers(JSX_FILE.test(file.path) ? blankJsxText(outputText) : outputText)
            .map((specifier) => input.resolveTarget(file, specifier))
            .filter((target): target is string => target !== undefined)
        );
      } catch {
        targets = undefined;
      }
    }
    runtimeTargets.set(node, targets);
    return targets;
  };

  /** An edge is erased when its importing file was judged and no longer imports the target. */
  const isErased = (from: string | undefined, to: string | undefined): boolean => {
    if (from === undefined || to === undefined) return false;
    const targets = targetsOf(from);
    return targets !== undefined && !targets.has(to);
  };
  const hasErasedEdge = (cycle: readonly string[]): boolean =>
    cycle.slice(0, -1).some((from, index) => isErased(from, cycle[index + 1]));

  const kept = input.cycles.filter((cycle) => !hasErasedEdge(cycle)).map((cycle) => [...cycle]);
  return { cycles: kept, dropped: input.cycles.length - kept.length, skipped: false };
}
