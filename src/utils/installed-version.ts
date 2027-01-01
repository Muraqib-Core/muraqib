import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { packageFromKey, pnpmDocuments, type LockedPackage } from "../core/helpers/pnpm-lock.js";
import { stripBom } from "../shared/json-text.js";
import { toPosix } from "../shared/paths.js";
import { detectProjectPackageManager, type PackageManager } from "./manager-detector.js";

/**
 * What a lock file records for a direct dependency, or undefined when it records nothing. `name` is the
 * real package behind an `npm:` alias. `version` is the address of a link, git or URL dependency.
 */
export type LockedVersionLookup = (name: string, declaredVersion: string) => LockedPackage | undefined;

/** The lookup of one importer (folder) of a parsed lock file, or undefined when the file does not list it. */
type LockLookups = (importerId: string) => LockedVersionLookup | undefined;

/** The dependency sections of a pnpm importer (and of the lock file root before lockfile v6). */
const PNPM_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(path: string): string | undefined {
  try {
    return stripBom(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** A pnpm importer's reference: `3.3.2(peers)`, `3.3.2_peers`, or for an alias `/name/1.0.0`, `/name@1.0.0` or `name@1.0.0`. */
function fromPnpmReference(dependency: string, reference: string): LockedPackage {
  const plain = /^(\d+\.\d+\.\d+[^_(/:]*)(?:[_(].*)?$/.exec(reference)?.[1];
  if (plain !== undefined) return { name: dependency, version: plain };
  const aliased = reference.startsWith("/") || /^(?:@[^/@]+\/)?[^/@:]+@\d[^(/:]*(?:\(.*)?$/.test(reference);
  return (aliased ? packageFromKey(reference) : undefined) ?? { name: dependency, version: reference };
}

function pnpmReader(content: string): LockLookups {
  const documents = pnpmDocuments(content);
  return (importerId) => pnpmLookup(documents, importerId);
}

function pnpmLookup(documents: ReturnType<typeof pnpmDocuments>, importerId: string): LockedVersionLookup | undefined {
  const roots = documents.map((document) => {
    const importers = document["importers"];
    // v5 and v6 lock files of a single project keep the sections at the top level.
    return isRecord(importers) ? importers[importerId] : importerId === "." ? document : undefined;
  });
  const root = roots.find(isRecord);
  if (root === undefined) return undefined;

  return (name) => {
    for (const section of PNPM_SECTIONS) {
      const deps = root[section];
      if (!isRecord(deps) || !Object.hasOwn(deps, name)) continue;
      const entry = deps[name];
      const reference = isRecord(entry) ? entry["version"] : entry;
      if (typeof reference === "string") return fromPnpmReference(name, reference);
    }
    return undefined;
  };
}

/** The entry of a `packages` map that Node would load for `dependency` from `importerId`. */
function nearestEntry(packages: Record<string, unknown>, importerId: string, dependency: string): unknown {
  const segments = importerId === "." ? [] : importerId.split("/");
  for (let depth = segments.length; depth >= 0; depth -= 1) {
    const key = [...segments.slice(0, depth), "node_modules", dependency].join("/");
    if (Object.hasOwn(packages, key)) return packages[key];
  }
  return undefined;
}

/** The package of a `package-lock.json` entry; lockfileVersion 1 writes an alias as `npm:name@1.0.0`. */
function fromNpmEntry(dependency: string, entry: unknown): LockedPackage | undefined {
  if (!isRecord(entry) || typeof entry["version"] !== "string") return undefined;
  const alias = /^npm:(@?[^@]+)@(.+)$/.exec(entry["version"]);
  if (alias !== null) return { name: alias[1] ?? dependency, version: alias[2] ?? "" };
  return { name: typeof entry["name"] === "string" ? entry["name"] : dependency, version: entry["version"] };
}

function npmReader(content: string): LockLookups {
  let lock: unknown;
  try {
    lock = JSON.parse(content);
  } catch {
    return () => undefined;
  }
  return (importerId) => npmLookup(lock, importerId);
}

function npmLookup(lock: unknown, importerId: string): LockedVersionLookup | undefined {
  if (!isRecord(lock)) return undefined;
  const packages = lock["packages"];
  const legacy = lock["dependencies"];
  // A directory the lock file does not list is not one of its workspaces. Version 1 has no workspaces.
  if (importerId !== "." && !(isRecord(packages) && Object.hasOwn(packages, importerId))) return undefined;

  return (name) => {
    const entry = isRecord(packages) ? nearestEntry(packages, importerId, name) : isRecord(legacy) ? legacy[name] : undefined;
    return fromNpmEntry(name, entry);
  };
}

/** Classic and berry `yarn.lock`: the entry whose header lists `name@range` (berry writes `name@npm:range`). */
function yarnLookup(content: string): LockedVersionLookup {
  const versions = new Map<string, string>();
  let descriptors: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith("#") || line.trim() === "") continue;
    if (!/^\s/.test(line)) {
      descriptors = line
        .trimEnd()
        .replace(/:$/, "")
        .split(",")
        // Berry quotes the whole list, classic each descriptor.
        .map((d) => d.trim().replace(/^"|"$/g, "").replace("@npm:", "@"));
      continue;
    }
    const version = /^ {2}version:?\s+"?([^"\s]+)"?\s*$/.exec(line)?.[1];
    if (version === undefined) continue;
    for (const descriptor of descriptors) versions.set(descriptor, version);
    descriptors = [];
  }
  return (name, declaredVersion) => {
    const version = versions.get(`${name}@${declaredVersion.replace(/^npm:/, "")}`);
    if (version === undefined) return undefined;
    return { name: /^npm:(@?[^@]+)@/.exec(declaredVersion)?.[1] ?? name, version };
  };
}

function yarnReader(content: string): LockLookups {
  const lookup = yarnLookup(content);
  return () => lookup;
}

/** Parses a lock file once; the result answers for any folder (importer) below it. */
type LockReader = (content: string) => LockLookups;

/** The parsed lock files of each folder, for reading the versions of many packages that share one lock file. */
export type LockFileCache = Map<string, LockLookups[]>;

/** Lock files that are read, in the order they are tried after those of the project's package manager. */
const LOCK_READERS: ReadonlyArray<readonly [string, PackageManager, LockReader]> = [
  ["pnpm-lock.yaml", "pnpm", pnpmReader],
  ["npm-shrinkwrap.json", "npm", npmReader],
  ["package-lock.json", "npm", npmReader],
  ["yarn.lock", "yarn", yarnReader],
];

/** The nearest directory with a lock file: the project's own, or a workspace root in the same repository. */
function lockDirectory(start: string): string | undefined {
  let directory = start;
  for (;;) {
    if (LOCK_READERS.some(([fileName]) => existsSync(join(directory, fileName)))) return directory;
    const parent = dirname(directory);
    if (parent === directory || existsSync(join(directory, ".git"))) return undefined;
    directory = parent;
  }
}

/** Parses every lock file of a folder, those of its package manager first. */
function parseLockFiles(directory: string): LockLookups[] {
  const manager = detectProjectPackageManager(directory);
  const readers = [...LOCK_READERS].sort((a, b) => Number(b[1] === manager) - Number(a[1] === manager));
  return readers.flatMap(([fileName, , reader]) => {
    const content = readText(join(directory, fileName));
    return content === undefined ? [] : [reader(content)];
  });
}

/**
 * Read the project's lock files once, for looking up the resolved version of its direct dependencies.
 *
 * @param projectPath - Project root
 * @param cache - Keeps the parsed files for the next call; only for calls within one audit
 * @returns Lookup that answers from the first lock file that records the dependency
 */
export function readLockedVersions(projectPath: string, cache: LockFileCache = new Map()): LockedVersionLookup {
  const start = resolve(projectPath);
  const directory = lockDirectory(start);
  if (directory === undefined) return () => undefined;
  const importerId = toPosix(relative(directory, start)) || ".";
  const files = cache.get(directory) ?? parseLockFiles(directory);
  cache.set(directory, files);
  const lookups = files.flatMap((file) => file(importerId) ?? []);
  return (name, declaredVersion) => {
    for (const lookup of lookups) {
      const locked = lookup(name, declaredVersion);
      if (locked !== undefined) return locked;
    }
    return undefined;
  };
}
