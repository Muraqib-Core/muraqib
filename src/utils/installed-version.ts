import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { stripBom } from "../shared/json-text.js";

/** The version of a direct dependency that a lock file records, or undefined when it records none. */
export type LockedVersionLookup = (name: string, declaredVersion: string) => string | undefined;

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

/** `3.3.2(react@18.0.0)` and `3.3.2_react@18.0.0` are both `3.3.2`. */
function withoutPeerSuffix(version: string): string {
  return (version.split("(")[0] ?? "").split("_")[0] ?? "";
}

function pnpmLookup(content: string): LockedVersionLookup | undefined {
  let lock: unknown;
  try {
    lock = parseYaml(content);
  } catch {
    return undefined;
  }
  if (!isRecord(lock)) return undefined;
  const importers = lock["importers"];
  const root = isRecord(importers) ? importers["."] : lock;
  if (!isRecord(root)) return undefined;

  return (name) => {
    for (const section of PNPM_SECTIONS) {
      const deps = root[section];
      if (!isRecord(deps) || !Object.hasOwn(deps, name)) continue;
      const entry = deps[name];
      const version = isRecord(entry) ? entry["version"] : entry;
      if (typeof version === "string") return withoutPeerSuffix(version);
    }
    return undefined;
  };
}

function npmLookup(content: string): LockedVersionLookup | undefined {
  let lock: unknown;
  try {
    lock = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (!isRecord(lock)) return undefined;
  const packages = lock["packages"];
  const legacy = lock["dependencies"];

  return (name) => {
    const entry = isRecord(packages) ? packages[`node_modules/${name}`] : isRecord(legacy) ? legacy[name] : undefined;
    const version = isRecord(entry) ? entry["version"] : undefined;
    return typeof version === "string" ? version : undefined;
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
        .map((d) => d.trim().replace(/^"|"$/g, "").replace("@npm:", "@"));
      continue;
    }
    const version = /^ {2}version:?\s+"?([^"\s]+)"?\s*$/.exec(line)?.[1];
    if (version === undefined) continue;
    for (const descriptor of descriptors) versions.set(descriptor, version);
    descriptors = [];
  }
  return (name, declaredVersion) => versions.get(`${name}@${declaredVersion.replace(/^npm:/, "")}`);
}

/** Lock files that are read, in the order they are tried. */
const LOCK_READERS: ReadonlyArray<readonly [string, (content: string) => LockedVersionLookup | undefined]> = [
  ["pnpm-lock.yaml", pnpmLookup],
  ["package-lock.json", npmLookup],
  ["npm-shrinkwrap.json", npmLookup],
  ["yarn.lock", yarnLookup],
];

/**
 * Read the project's lock files once, for looking up the resolved version of its direct dependencies.
 *
 * @param projectPath - Project root
 * @returns Lookup that answers from the first lock file that records the dependency
 */
export function readLockedVersions(projectPath: string): LockedVersionLookup {
  const lookups: LockedVersionLookup[] = [];
  for (const [fileName, reader] of LOCK_READERS) {
    const content = readText(join(projectPath, fileName));
    const lookup = content === undefined ? undefined : reader(content);
    if (lookup !== undefined) lookups.push(lookup);
  }
  return (name, declaredVersion) => {
    for (const lookup of lookups) {
      const version = lookup(name, declaredVersion);
      if (version !== undefined) return version;
    }
    return undefined;
  };
}
