/**
 * The tsconfig files of a monorepo's packages: what each package compiles with, and which file is responsible for a loose
 * setting, so one shared config gives one finding and not one per package.
 *
 * Unlike `tsconfig-parser`, `extends` may name a package of the project (`@repo/typescript-config/base.json`), and no file
 * outside the project is read. Used only for the packages `--workspaces` adds.
 */
import fs from "node:fs";
import path from "node:path";
import { readJsonFile } from "../../shared/fs-safe.js";
import { isFileInside } from "../../utils/find-apps.js";
import { parseJsonc, referencePaths } from "./tsconfig-parser.js";

type Json = Record<string, unknown>;

/** A setting that is wrong for at least one package. */
export interface TsconfigProblem {
  setting: "strict" | "noImplicitAny";
  /** Absolute path of the file to change. */
  file: string;
  /** True when only a `references` entry leads to the file. */
  isReferenced: boolean;
  /** For a file that only holds `references`: the configs behind it that are not strict. */
  loose: string[];
}

/** Files whose loose setting the root findings already cover, as absolute paths. */
export type CoveredFiles = Readonly<Record<TsconfigProblem["setting"], ReadonlySet<string>>>;

/** Where a value was found. `isComplete` is false when a config that could have set it cannot be read. */
interface Found {
  value: unknown;
  file: string | undefined;
  isComplete: boolean;
}

/** A config without any `strict`, the package config that leads to it, and the last config it extends. */
interface MissingStrict {
  target: string;
  owner: string;
  base: string;
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Splits `@repo/config/base.json` into the package name and the path in it. */
function splitPackagePath(specifier: string): { name: string; inner: string } {
  const parts = specifier.split("/");
  const length = specifier.startsWith("@") ? 2 : 1;
  return { name: parts.slice(0, length).join("/"), inner: parts.slice(length).join("/") };
}

/** Reads the tsconfig files of a project. Every file is parsed once, however many packages extend it. */
export class WorkspaceTsconfigs {
  private readonly parsed = new Map<string, { config?: Json; error?: string }>();
  private folders: Map<string, string | undefined> | undefined;

  /**
   * @param root - Project root
   * @param packages - Folders of the nested packages relative to the root, each once
   * @param isOutside - What `outsideProjectCheck` returned for the root
   */
  constructor(
    private readonly root: string,
    private readonly packages: readonly string[],
    private readonly isOutside: (file: string) => boolean
  ) {}

  /**
   * Why a config cannot be used.
   *
   * @param file - Absolute path of a tsconfig
   * @returns The syntax or read error, or undefined when the file is fine
   */
  errorOf(file: string): string | undefined {
    return this.load(file).error;
  }

  /**
   * The loose settings of the package configs, each at the file responsible for it and each once.
   *
   * @param configs - Absolute paths of the `tsconfig.json` files of the packages
   * @param isStrictByDefault - Whether a config in this folder is strict when it does not say
   * @param covered - Files that need no finding, because the root findings name the same cause
   * @returns The problems, sorted by file
   */
  problems(configs: readonly string[], isStrictByDefault: (dir: string) => boolean, covered: CoveredFiles): TsconfigProblem[] {
    const found = [...this.strictProblems(configs, isStrictByDefault, covered.strict), ...this.implicitAnyProblems(configs, covered.noImplicitAny)];
    return found.sort((a, b) => a.file.localeCompare(b.file, "en") || a.setting.localeCompare(b.setting, "en"));
  }

  /**
   * The file that decides an option of a config: the one that writes it, or the last one it extends when none does.
   *
   * @param file - Absolute path of a tsconfig
   * @param option - Compiler option name
   * @returns Absolute path
   */
  causeOf(file: string, option: string): string {
    return this.option(file, option).file ?? this.lastBase(file);
  }

  private strictProblems(configs: readonly string[], isStrictByDefault: (dir: string) => boolean, covered: ReadonlySet<string>): TsconfigProblem[] {
    const written = new Set<string>();
    const missing = new Map<string, MissingStrict>();
    for (const owner of configs) {
      // As for the root, a config without any compiler options is not judged.
      if (covered.has(owner) || this.find(owner, ({ compilerOptions }) => compilerOptions).value === undefined) continue;
      const behind = this.option(owner, "strict").value ? undefined : this.configsBehind(owner);
      for (const target of behind ?? [owner]) {
        const strict = this.option(target, "strict");
        if (strict.value || covered.has(target)) continue;
        if (strict.file !== undefined) written.add(strict.file);
        // Unknown when a base cannot be read: it may be the one that turns strict on.
        else if (strict.isComplete && !isStrictByDefault(path.dirname(target)) && (target === owner || !missing.has(target))) {
          missing.set(target, { target, owner, base: this.lastBase(target) });
        }
      }
    }
    const problem = (file: string, loose: string[] = []): TsconfigProblem => ({ setting: "strict", file, isReferenced: false, loose });
    const uncovered = [...missing.values()].filter(({ base }) => !covered.has(base));
    return [...[...written].filter((file) => !covered.has(file)).map((file) => problem(file)), ...this.placeMissing(uncovered, problem)];
  }

  /** A base that several configs share is named once; otherwise the config of the package is. */
  private placeMissing(missing: readonly MissingStrict[], problem: (file: string, loose?: string[]) => TsconfigProblem): TsconfigProblem[] {
    const users = new Map<string, number>();
    for (const { base } of missing) users.set(base, (users.get(base) ?? 0) + 1);
    const shared = new Set([...users].filter(([, count]) => count > 1).map(([base]) => base));
    const looseByOwner = new Map<string, string[]>();
    for (const { target, owner, base } of missing) {
      if (!shared.has(base)) looseByOwner.set(owner, [...(looseByOwner.get(owner) ?? []), ...(target === owner ? [] : [target])]);
    }
    for (const base of shared) looseByOwner.delete(base);
    return [...[...shared].map((file) => problem(file)), ...[...looseByOwner].map(([owner, loose]) => problem(owner, loose))];
  }

  private implicitAnyProblems(configs: readonly string[], covered: ReadonlySet<string>): TsconfigProblem[] {
    const direct = new Set<string>();
    const referenced = new Set<string>();
    const collect = (config: string, into: Set<string>): void => {
      const { value, file } = this.option(config, "noImplicitAny");
      if (value === false && file !== undefined) into.add(file);
    };
    for (const config of configs) {
      collect(config, direct);
      // As for the root, a config with compiler options of its own is judged by those alone.
      if (!isRecord(this.load(config).config?.["compilerOptions"])) for (const target of this.configsBehind(config) ?? []) collect(target, referenced);
    }
    return [...new Set([...direct, ...referenced])]
      .filter((file) => !covered.has(file))
      .map((file) => ({ setting: "noImplicitAny", file, isReferenced: !direct.has(file), loose: [] }));
  }

  private load(file: string): { config?: Json; error?: string } {
    const known = this.parsed.get(file);
    if (known !== undefined) return known;
    let result: { config?: Json; error?: string };
    try {
      if (!isFileInside(file, this.isOutside)) throw new Error("not a file of the project");
      const parsed = parseJsonc(fs.readFileSync(file, "utf-8"));
      result = { config: isRecord(parsed) ? parsed : {} };
    } catch (error) {
      result = { error: error instanceof Error ? error.message : String(error) };
    }
    this.parsed.set(file, result);
    return result;
  }

  /**
   * Searches a config and then the ones it extends, the last one first because it wins. A file is visited once, so
   * configs that extend each other in a circle end the search.
   */
  private find(start: string, pick: (config: Json) => unknown): Found {
    const pending = [start];
    const seen = new Set<string>();
    let isComplete = true;
    for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      const { config } = this.load(file);
      if (config === undefined) {
        isComplete = false;
        continue;
      }
      const value = pick(config);
      if (value !== undefined) return { value, file, isComplete };
      for (const base of this.basesOf(file, config)) {
        if (base === undefined) isComplete = false;
        else pending.push(base);
      }
    }
    return { value: undefined, file: undefined, isComplete };
  }

  private option(file: string, name: string): Found {
    return this.find(file, ({ compilerOptions }) => (isRecord(compilerOptions) && Object.hasOwn(compilerOptions, name) ? compilerOptions[name] : undefined));
  }

  /** The end of the `extends` chain of a config: the config itself when it extends nothing. */
  private lastBase(start: string): string {
    const seen = new Set<string>();
    let last = start;
    for (let file: string | undefined = start; file !== undefined; ) {
      last = file;
      seen.add(file);
      const { config } = this.load(file);
      file = config === undefined ? undefined : this.basesOf(file, config).filter((base) => base !== undefined && !seen.has(base)).pop();
    }
    return last;
  }

  /** The configs a config extends, in order; undefined stands for one that is not a file of the project. */
  private basesOf(file: string, config: Json): Array<string | undefined> {
    const { extends: value } = config;
    const names: unknown[] = Array.isArray(value) ? value : value === undefined ? [] : [value];
    return names.map((name) => (typeof name === "string" ? this.resolveBase(path.dirname(file), name) : undefined));
  }

  private resolveBase(dir: string, name: string): string | undefined {
    const exists = (candidate: string): boolean => isFileInside(candidate, this.isOutside);
    if (name.startsWith(".") || path.isAbsolute(name)) {
      const file = path.resolve(dir, name);
      return [file, `${file}.json`].find(exists);
    }
    const { name: packageName, inner } = splitPackagePath(name);
    const folder = this.packageFolder(packageName);
    if (folder === undefined) return undefined;
    if (inner === "") {
      const manifest = readJsonFile(path.join(folder, "package.json"));
      const main = isRecord(manifest) && typeof manifest["tsconfig"] === "string" ? manifest["tsconfig"] : "tsconfig.json";
      return [path.resolve(folder, main)].find(exists);
    }
    const file = path.resolve(folder, inner);
    return [file, `${file}.json`, path.join(file, "tsconfig.json")].find(exists);
  }

  /** The folder of the package with this name; undefined when there is none, or several and nothing says which one. */
  private packageFolder(name: string): string | undefined {
    if (this.folders === undefined) {
      this.folders = new Map();
      for (const folder of ["", ...this.packages]) {
        const dir = path.resolve(this.root, folder);
        const manifest = readJsonFile(path.join(dir, "package.json"));
        const own = isRecord(manifest) ? manifest["name"] : undefined;
        if (typeof own === "string") this.folders.set(own, this.folders.has(own) ? undefined : dir);
      }
    }
    return this.folders.get(name);
  }

  /** The configs behind a file that only holds `references`, as Vite creates it; undefined for any other config. */
  private configsBehind(start: string): string[] | undefined {
    const first = this.referencesOf(start);
    if (first === undefined) return undefined;
    const pending = [...first];
    const seen = new Set([start]);
    const configs: string[] = [];
    for (const file of pending) {
      if (seen.has(file)) continue;
      seen.add(file);
      const nested = this.referencesOf(file);
      if (nested === undefined) configs.push(file);
      else pending.push(...nested);
    }
    return configs;
  }

  private referencesOf(file: string): string[] | undefined {
    const { config } = this.load(file);
    const references = config === undefined ? undefined : referencePaths(file, config);
    if (references === undefined) return undefined;
    const include = this.find(file, (each) => (Array.isArray(each["include"]) ? each["include"] : undefined));
    // An unreadable base may name files to compile, so the file is judged by its own options.
    const compilesFiles = Array.isArray(include.value) ? include.value.length > 0 : !include.isComplete;
    return compilesFiles ? undefined : references;
  }
}
