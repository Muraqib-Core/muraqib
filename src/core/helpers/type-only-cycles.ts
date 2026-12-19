/**
 * Drops import cycles that only exist in types.
 *
 * The import graph counts every `import { X } from "./x"` as an edge, but TypeScript erases an import whose
 * bindings are used only as types, so such an edge does not exist at runtime. For each candidate cycle the
 * importing files are transpiled the way `tsc` would (`ts.transpileModule`, with the compiler options of the
 * audited project's tsconfig) and the cycle is dropped when at least one of its edges is gone from the output.
 *
 * The compiler is resolved from the audited project itself, not from Muraqib's own `typescript` dependency, first
 * `typescript`, then `@typescript/typescript6` (the 6.x compiler API that Microsoft publishes next to typescript 7).
 * Without a usable one, nothing is filtered. The filter only ever removes cycles; it cannot add one.
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { maskLiteralsAndComments } from "../../utils/code-mask.js";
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
  /** The compiler's own version (`ts.version`), when it exports one. */
  version?: string;
}

/** Loads the compiler API, or returns `undefined` when it cannot be resolved. */
export type TypeScriptLoader = (projectRoot: string) => TypeScriptApi | undefined;

/** The package that publishes the 6.x compiler API for projects that use typescript 7. */
export const COMPAT_TYPESCRIPT_PACKAGE = "@typescript/typescript6";

/** A compiler API together with the package it was loaded from. */
export interface LoadedCompiler {
  api: TypeScriptApi;
  /** `typescript` or {@link COMPAT_TYPESCRIPT_PACKAGE}. */
  packageName: string;
}

/** Loads the compiler API of the audited project together with the package it came from. */
export type CompilerLoader = (projectRoot: string) => LoadedCompiler | undefined;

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
  /** Replaces the whole lookup with a loader that returns only the API (used by tests and callers that know it). */
  loadTypeScript?: TypeScriptLoader;
  /** Replaces the default lookup (`typescript`, then `@typescript/typescript6`) and reports which package was used. */
  loadCompiler?: CompilerLoader;
  /** The version of the `typescript` installed for the project, if any (defaults to reading its package.json). */
  readTypeScriptVersion?: (projectRoot: string) => string | undefined;
}

export interface TypeOnlyFilterResult {
  /** Cycles that still exist at runtime, or could not be judged. */
  cycles: string[][];
  /** How many cycles were dropped because one of their edges is erased by TypeScript. */
  dropped: number;
  /** `true` when cycles were found but `typescript` could not be used, so nothing was filtered. */
  skipped: boolean;
  /** Set with `skipped`: the version of a `typescript` that was found but lacks the compiler API (for example 7.x). */
  unsupportedVersion?: string;
  /** Set when the filter ran with {@link COMPAT_TYPESCRIPT_PACKAGE}: which package, and the compiler version it exports. */
  compat?: { packageName: string; version?: string };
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
/** TypeScript's "No inputs were found in config file": expected, because the file list is not read here. */
const NO_INPUTS = 18003;

/** The nearest `node_modules/<packageName>` from a folder upwards; global folders and `NODE_PATH` are not searched. */
function findInstalledPackage(dir: string, packageName: string): string | undefined {
  const candidate = path.join(dir, "node_modules", ...packageName.split("/"));
  if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
  const parent = path.dirname(dir);
  return parent === dir ? undefined : findInstalledPackage(parent, packageName);
}

/** `typescript` versions on which the type-only filter was run and checked; other versions are not promised. */
export const VERIFIED_TYPESCRIPT_VERSIONS: readonly string[] = ["5.9.3", "6.0.3"];

/** The `version` of the `typescript` package installed for the project, or `undefined` when there is none. */
export function readInstalledTypeScriptVersion(projectRoot: string): string | undefined {
  try {
    const installed = findInstalledPackage(path.resolve(projectRoot), "typescript");
    if (installed === undefined) return undefined;
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(installed, "package.json"), "utf8"));
    const version = (manifest as { version?: unknown } | null)?.version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
}

/** Requires one package folder and returns its compiler API, or `undefined` when it cannot be loaded or lacks the API. */
function loadApiFrom(installed: string): TypeScriptApi | undefined {
  try {
    const loaded: unknown = createRequire(path.join(installed, "package.json"))(installed);
    const candidate = (loaded as { default?: unknown } | null)?.default ?? loaded;
    return isTypeScriptApi(candidate) ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolves the compiler from the audited project (its own `node_modules`, or those of a parent folder), never from
 * Muraqib's own dependencies: `typescript` when it provides `transpileModule`, otherwise `@typescript/typescript6`.
 */
export function loadProjectCompiler(projectRoot: string): LoadedCompiler | undefined {
  const start = path.resolve(projectRoot);
  for (const packageName of ["typescript", COMPAT_TYPESCRIPT_PACKAGE]) {
    const installed = findInstalledPackage(start, packageName);
    const api = installed === undefined ? undefined : loadApiFrom(installed);
    if (api !== undefined) return { api, packageName };
  }
  return undefined;
}

/** The compiler API of the audited project (see {@link loadProjectCompiler}), or `undefined` when there is none. */
export function loadProjectTypeScript(projectRoot: string): TypeScriptApi | undefined {
  return loadProjectCompiler(projectRoot)?.api;
}

function isTypeScriptApi(value: unknown): value is TypeScriptApi {
  const api = value as Partial<TypeScriptApi> | null;
  return (
    typeof api?.transpileModule === "function" &&
    typeof api.readConfigFile === "function" &&
    typeof api.parseJsonConfigFileContent === "function" &&
    typeof api.sys === "object" &&
    api.ModuleKind !== undefined &&
    api.ScriptTarget !== undefined &&
    api.JsxEmit !== undefined
  );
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
    if (parsed.errors.some((error) => error.code !== NO_INPUTS)) return undefined;
    return Object.fromEntries(
      RELEVANT_OPTIONS.filter((key) => parsed.options[key] !== undefined).map((key) => [key, parsed.options[key]])
    );
  } catch {
    return undefined;
  }
}

/** A loader that returns only the API stands for the project's own `typescript`. */
function toCompiler(api: TypeScriptApi | undefined): LoadedCompiler | undefined {
  return api === undefined ? undefined : { api, packageName: "typescript" };
}

/**
 * Drops every cycle in which at least one edge is erased when the importing file is compiled.
 * An edge is judged runtime whenever it cannot be judged (not a TypeScript file, a transpile error).
 */
export function dropTypeOnlyCycles(input: TypeOnlyFilterInput): TypeOnlyFilterResult {
  const involvesTypeScript = input.cycles.some((cycle) => cycle.some((node) => TYPESCRIPT_FILE.test(node)));
  // Cycles made only of JavaScript files have nothing to erase, so there is nothing to skip either.
  if (!involvesTypeScript) return { cycles: input.cycles.map((cycle) => [...cycle]), dropped: 0, skipped: false };
  const compiler: LoadedCompiler | undefined =
    input.loadTypeScript === undefined
      ? (input.loadCompiler ?? loadProjectCompiler)(input.projectRoot)
      : toCompiler(input.loadTypeScript(input.projectRoot));
  const ts = compiler?.api;
  if (ts === undefined) {
    const version = (input.readTypeScriptVersion ?? readInstalledTypeScriptVersion)(input.projectRoot);
    return {
      cycles: input.cycles.map((cycle) => [...cycle]),
      dropped: 0,
      skipped: true,
      ...(version === undefined ? {} : { unsupportedVersion: version }),
    };
  }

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
          extractImportSpecifiers(outputText)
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
  const version = typeof ts.version === "string" ? ts.version : undefined;
  return {
    cycles: kept,
    dropped: input.cycles.length - kept.length,
    skipped: false,
    ...(compiler?.packageName === COMPAT_TYPESCRIPT_PACKAGE
      ? { compat: { packageName: COMPAT_TYPESCRIPT_PACKAGE, ...(version === undefined ? {} : { version }) } }
      : {}),
  };
}
