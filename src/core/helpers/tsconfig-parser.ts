/**
 * TypeScript config parsing with JSON with comments support.
 * Extracted to reduce config-guard.ts bundle size.
 */

import fs from "fs";
import path from "path";

const MAX_TSCONFIG_EXTENDS_DEPTH = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What to emit for the text starting at an index outside any string, and the last index it consumed. */
interface ScanStep {
  emit: string;
  last: number;
}

/**
 * Copies `text`, passing string literals (with escapes) through untouched and letting `step`
 * decide what each character outside a string becomes.
 */
function scanOutsideStrings(text: string, step: (text: string, index: number) => ScanStep): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";

    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    const result = step(text, i);
    out += result.emit;
    i = result.last;
  }
  return out;
}

/** Drops `//` and block comments; a line comment keeps its newline. */
function dropComment(text: string, i: number): ScanStep {
  const ch = text[i] ?? "";
  const next = text[i + 1] ?? "";
  if (ch === "/" && next === "/") {
    let end = i;
    while (end < text.length && text[end] !== "\n") end++;
    return { emit: "\n", last: end };
  }
  if (ch === "/" && next === "*") {
    let end = i + 2;
    while (end < text.length && !(text[end] === "*" && text[end + 1] === "/")) end++;
    return { emit: "", last: end + 1 };
  }
  return { emit: ch, last: i };
}

/** Drops a comma whose next non-whitespace character closes an object or array. */
function dropTrailingComma(text: string, i: number): ScanStep {
  const ch = text[i] ?? "";
  if (ch !== ",") return { emit: ch, last: i };
  let j = i + 1;
  while (j < text.length && /\s/.test(text[j] ?? "")) j++;
  const following = text[j];
  return { emit: following === "}" || following === "]" ? "" : ch, last: i };
}

function stripJsonCommentsAndTrailingCommas(input: string): string {
  // Remove UTF-8 BOM if present
  const text = input.startsWith("﻿") ? input.slice(1) : input;
  return scanOutsideStrings(scanOutsideStrings(text, dropComment), dropTrailingComma);
}

/**
 * Parses JSON that may hold comments and trailing commas.
 *
 * @param input - File content
 * @returns The parsed value
 * @throws SyntaxError when it is not valid JSON
 */
export function parseJsonc(input: string): unknown {
  return JSON.parse(stripJsonCommentsAndTrailingCommas(input));
}

/** The existing relative files a parsed tsconfig extends, in order. Configs of installed packages are not followed. */
function extendedConfigs(configPath: string, config: Record<string, unknown>): string[] {
  const extendsValue = config.extends;
  const parents: unknown[] = Array.isArray(extendsValue) ? extendsValue : [extendsValue];
  return parents.flatMap((parent) => {
    if (typeof parent !== "string" || !parent.startsWith(".")) return [];
    const file = path.resolve(path.dirname(configPath), parent);
    return [file, `${file}.json`].find((candidate) => fs.existsSync(candidate)) ?? [];
  });
}

/**
 * The compiler options a tsconfig takes over from `basePath`: it extends that file, directly or through others, and does
 * not write the option itself.
 *
 * @param configPath - The tsconfig that may extend the base
 * @param basePath - The base config
 * @returns A test for option names; always false when the base is not extended or a file cannot be parsed
 */
export function inheritedFrom(configPath: string, basePath: string): (option: string) => boolean {
  const base = path.resolve(basePath);
  const written = new Set<string>();
  const reaches = (file: string, depth: number): boolean => {
    if (path.resolve(file) === base) return true;
    if (depth > MAX_TSCONFIG_EXTENDS_DEPTH) return false;
    const parsed = parseJsonc(fs.readFileSync(file, "utf-8"));
    if (!isRecord(parsed) || !extendedConfigs(file, parsed).some((parent) => reaches(parent, depth + 1))) return false;
    if (isRecord(parsed.compilerOptions)) for (const option of Object.keys(parsed.compilerOptions)) written.add(option);
    return true;
  };
  try {
    return reaches(configPath, 0) ? (option) => !written.has(option) : () => false;
  } catch {
    return () => false;
  }
}

/** True when a config, or one it extends, names files to compile with a non-empty `include`. */
function includesFiles(file: string, config: Record<string, unknown>, depth = 0): boolean {
  if (Array.isArray(config.include)) return config.include.length > 0;
  if (depth >= MAX_TSCONFIG_EXTENDS_DEPTH) return false;
  return extendedConfigs(file, config).some((parent) => {
    const parsed = parseJsonc(fs.readFileSync(parent, "utf-8"));
    return isRecord(parsed) && includesFiles(parent, parsed, depth + 1);
  });
}

/**
 * The configs that `references` names in a tsconfig with an empty `files`. A folder reference means its `tsconfig.json`.
 *
 * @param file - Path of the tsconfig
 * @param config - Its parsed content
 * @returns Absolute paths, or undefined when it has no `references` or names files itself
 */
export function referencePaths(file: string, config: Record<string, unknown>): string[] | undefined {
  if (!Array.isArray(config.references) || config.references.length === 0) return undefined;
  if (!Array.isArray(config.files) || config.files.length > 0) return undefined;
  const references: unknown[] = config.references;
  return references.flatMap((reference) => {
    const target = isRecord(reference) ? reference.path : undefined;
    if (typeof target !== "string") return [];
    const resolved = path.resolve(path.dirname(file), target);
    return fs.statSync(resolved, { throwIfNoEntry: false })?.isDirectory() === true ? path.join(resolved, "tsconfig.json") : resolved;
  });
}

/**
 * The configs a solution file points to: a tsconfig with `references` that compiles nothing itself (an empty `files` and
 * no `include`), as Vite creates it.
 *
 * @returns Absolute paths, or undefined when the config is not a solution file
 */
function solutionReferences(file: string): string[] | undefined {
  const config = parseJsonc(fs.readFileSync(file, "utf-8"));
  const references = isRecord(config) ? referencePaths(file, config) : undefined;
  return references === undefined || !isRecord(config) || includesFiles(file, config) ? undefined : references;
}

/** A config that a solution file points to, directly or through another solution file. */
interface ReferencedConfig {
  file: string;
  /** False when it is missing, broken, not to be read, or a solution file that names no config. */
  isReadable: boolean;
}

/**
 * The configs behind a solution file that compile something. References of a referenced solution file are followed too.
 *
 * @returns The configs, empty when it leads to none (circular references); undefined when `configPath` is not a solution file
 */
function configsBehind(configPath: string, isOutside: (file: string) => boolean): ReferencedConfig[] | undefined {
  const start = path.resolve(configPath);
  let pending: string[] | undefined;
  try {
    pending = solutionReferences(start);
  } catch {
    // An unreadable base may name files to compile, so the file is judged by its own options.
    return undefined;
  }
  if (pending === undefined) return undefined;
  const configs: ReferencedConfig[] = [];
  const seen = new Set([start]);
  for (const file of pending) {
    if (seen.has(file)) continue;
    seen.add(file);
    try {
      const nested = isOutside(file) ? [] : solutionReferences(file);
      if (nested !== undefined && nested.length > 0) pending.push(...nested);
      else configs.push({ file, isReadable: nested === undefined });
    } catch {
      configs.push({ file, isReadable: false });
    }
  }
  return configs;
}

/**
 * Which configs behind a solution file do not turn `strict` on. A config that is missing, broken or not to be read counts
 * as not strict, because nothing shows that it is.
 *
 * @param configPath - The tsconfig to look at
 * @param isOutside - Files that must not be read
 * @param isStrictByDefault - Whether a config in this folder is strict when it does not say
 * @returns Absolute paths, empty when every referenced config is strict; the solution file itself when it leads to no
 * config at all (circular references); undefined when `configPath` is not a solution file
 */
export function looseReferences(
  configPath: string,
  isOutside: (file: string) => boolean,
  isStrictByDefault: (dir: string) => boolean = () => false
): string[] | undefined {
  const configs = configsBehind(configPath, isOutside);
  if (configs === undefined) return undefined;
  if (configs.length === 0) return [path.resolve(configPath)];
  const isStrict = (file: string): boolean => Boolean(readCompilerOptions(file)?.strict ?? isStrictByDefault(path.dirname(file)));
  return configs.filter(({ file, isReadable }) => !isReadable || !isStrict(file)).map(({ file }) => file);
}

/** True when a tsconfig has `compilerOptions` itself, not only through a config it extends. */
function writesCompilerOptions(file: string): boolean {
  const config = parseJsonc(fs.readFileSync(file, "utf-8"));
  return isRecord(config) && isRecord(config.compilerOptions);
}

/** The file that decides an option of a config: the config itself, or the last one it extends that has the option. */
function optionSource(file: string, option: string, depth = 0): string | undefined {
  const config = parseJsonc(fs.readFileSync(file, "utf-8"));
  if (!isRecord(config)) return undefined;
  if (isRecord(config.compilerOptions) && Object.hasOwn(config.compilerOptions, option)) return file;
  if (depth >= MAX_TSCONFIG_EXTENDS_DEPTH) return undefined;
  for (const parent of extendedConfigs(file, config).reverse()) {
    try {
      const source = optionSource(parent, option, depth + 1);
      if (source !== undefined) return source;
    } catch {
      // skip unreadable parent, as readCompilerOptions does
    }
  }
  return undefined;
}

/**
 * Where the configs behind a solution file turn an option off (`false`). A solution file that writes `compilerOptions` of
 * its own is judged by those alone, so its references are not looked at.
 *
 * @param configPath - The tsconfig to look at
 * @param option - Compiler option name
 * @param isOutside - Files that must not be read; a base outside the project is named by the config that extends it
 * @returns Absolute paths of the files that write the option, each once; empty when `configPath` is not a solution file or
 * has its own `compilerOptions`
 */
export function referencesTurningOff(configPath: string, option: string, isOutside: (file: string) => boolean): string[] {
  const configs = configsBehind(configPath, isOutside);
  if (configs === undefined || writesCompilerOptions(configPath)) return [];
  const sources = configs.flatMap(({ file, isReadable }) => {
    if (!isReadable || readCompilerOptions(file)?.[option] !== false) return [];
    const source = optionSource(file, option) ?? file;
    return [isOutside(source) ? file : source];
  });
  return [...new Set(sources)];
}

/**
 * Read compiler options.
 *
 * @param configPath - Config path
 * @param depth - Depth
 * @returns Read compiler options result
 */
export function readCompilerOptions(configPath: string, depth = 0): Record<string, unknown> | undefined {
  const parsed = parseJsonc(fs.readFileSync(configPath, "utf-8"));
  const config = isRecord(parsed) ? parsed : {};
  let merged: Record<string, unknown> | undefined;

  if (depth < MAX_TSCONFIG_EXTENDS_DEPTH) {
    for (const parentPath of extendedConfigs(configPath, config)) {
      try {
        const parentOptions = readCompilerOptions(parentPath, depth + 1);
        if (parentOptions) merged = { ...(merged ?? {}), ...parentOptions };
      } catch {
        // skip unreadable parent
      }
    }
  }

  if (isRecord(config.compilerOptions)) {
    merged = { ...(merged ?? {}), ...config.compilerOptions };
  }
  return merged;
}
