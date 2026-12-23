import * as fs from "node:fs";
import * as path from "node:path";
import {
  collectNpmLockVersions,
  collectPnpmLockVersions,
  collectYarnLockVersions,
  type PackageVersions,
} from "../../../core/helpers/lockfile-duplicates.js";
import { stripBom } from "../../../shared/json-text.js";

/** One `name@version` pair a lockfile installs. */
export interface LockedPackage {
  name: string;
  version: string;
  /** Lockfile that lists it, relative to the project root. */
  lockfile: string;
}

/** What the lockfiles of a project say is installed. */
export interface LockedPackages {
  packages: LockedPackage[];
  /** Version the root `package.json` declaration of `name` resolves to; undefined when the lockfile cannot say. */
  rootVersion: (name: string, declared: string) => string | undefined;
}

/**
 * A berry `resolution:` line. `"a@npm:1.0.0"` and `"b@patch:b@npm%3A2.0.0#x"` match (the real package name, even for
 * an alias); `"c@workspace:packages/c"` does not.
 */
const BERRY_RESOLUTION = /^ {2}resolution: "(@?[^@"]+)@(?:npm:|patch:[^"]*?npm%3A)([^"#&:]+)/;

/** The versions of a berry lockfile, or of a classic one when it has no `resolution:` lines. */
function collectYarn(content: string, into: PackageVersions): void {
  if (!content.includes("\n  resolution: ")) {
    collectYarnLockVersions(content, into);
    return;
  }
  for (const line of content.split(/\r?\n/)) {
    const match = BERRY_RESOLUTION.exec(line);
    const name = match?.[1];
    const version = match?.[2];
    if (name === undefined || version === undefined) continue;
    into.set(name, (into.get(name) ?? new Set<string>()).add(version));
  }
}

/** Version a yarn header for `name@declared` resolves to (classic `name@^1` and berry `name@npm:^1`). */
function yarnDeclaredVersion(content: string, name: string, declared: string): string | undefined {
  const wanted = new Set([`${name}@${declared}`, `${name}@npm:${declared}`]);
  let inEntry = false;
  for (const line of content.split(/\r?\n/)) {
    if (!/^\s/.test(line)) {
      inEntry = line.replace(/:\s*$/, "").split(",").some((d) => wanted.has(d.trim().replace(/"/g, "")));
      continue;
    }
    if (!inEntry) continue;
    const version = /^\s+version:?\s+"?([^"\s]+)/.exec(line)?.[1];
    if (version !== undefined) return version;
  }
  return undefined;
}

function npmRootVersion(content: string, name: string): string | undefined {
  try {
    const parsed = JSON.parse(content) as { packages?: Record<string, { version?: string }>; dependencies?: Record<string, { version?: string }> };
    return parsed.packages?.[`node_modules/${name}`]?.version ?? parsed.dependencies?.[name]?.version;
  } catch {
    return undefined;
  }
}

/** Registry versions only: a `file:`, `link:` or git entry has no version OSV can judge. */
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const LOCKFILES: ReadonlyArray<{ name: string; collect: (content: string, into: PackageVersions) => void }> = [
  { name: "package-lock.json", collect: collectNpmLockVersions },
  { name: "yarn.lock", collect: collectYarn },
  { name: "pnpm-lock.yaml", collect: collectPnpmLockVersions },
];

/**
 * Reads every package the project's lockfiles install, which covers workspaces and transitive dependencies.
 *
 * @param projectPath - Project root
 * @returns The packages sorted by name and version, or undefined when no lockfile lists any
 */
export function readLockedPackages(projectPath: string): LockedPackages | undefined {
  const packages = new Map<string, LockedPackage>();
  const contents = new Map<string, string>();
  for (const { name: lockfile, collect } of LOCKFILES) {
    const file = path.join(projectPath, lockfile);
    if (!fs.existsSync(file)) continue;
    const content = stripBom(fs.readFileSync(file, "utf8"));
    contents.set(lockfile, content);
    const versions: PackageVersions = new Map();
    collect(content, versions);
    for (const [name, set] of versions) {
      for (const version of set) {
        if (EXACT_VERSION.test(version)) packages.set(`${name}@${version}`, { name, version, lockfile });
      }
    }
  }
  if (packages.size === 0) return undefined;

  const byName = new Map<string, string[]>();
  for (const { name, version } of packages.values()) byName.set(name, [...(byName.get(name) ?? []), version]);

  const rootVersion = (name: string, declared: string): string | undefined => {
    const npm = contents.get("package-lock.json");
    const yarn = contents.get("yarn.lock");
    const fromLock =
      (npm === undefined ? undefined : npmRootVersion(npm, name)) ??
      (yarn === undefined ? undefined : yarnDeclaredVersion(yarn, name, declared));
    if (fromLock !== undefined) return fromLock;
    const known = byName.get(name) ?? [];
    if (known.includes(declared)) return declared;
    return known.length === 1 ? known[0] : undefined;
  };

  return {
    packages: [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || compare(a.version, b.version)),
    rootVersion,
  };
}

function compare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}
