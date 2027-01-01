/**
 * Which TypeScript version a folder compiles with, because it decides what a missing `strict` means: TypeScript 6 turned
 * it on by default.
 */
import { dirname, join, relative } from "node:path";
import semver from "semver";
import { readJsonFile } from "../../shared/fs-safe.js";
import { readLockedVersions, type LockFileCache } from "../../utils/installed-version.js";

const PACKAGE = "typescript";

/** The first major version that is strict unless `strict` is `false`. */
const STRICT_BY_DEFAULT_MAJOR = 6;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The folder and those above it, up to the project root; only the folder itself when it is outside the root. */
function foldersUpTo(dir: string, root: string): string[] {
  const inside = relative(root, dir);
  if (inside.startsWith("..")) return [dir];
  const folders = [dir];
  for (let folder = dir; relative(root, folder) !== "" && dirname(folder) !== folder; ) {
    folder = dirname(folder);
    folders.push(folder);
  }
  return folders;
}

/** The version in `node_modules/typescript`; an alias to another package does not count. */
function installedIn(folder: string): string | undefined {
  const manifest = readJsonFile(join(folder, "node_modules", PACKAGE, "package.json"));
  if (!isRecord(manifest) || manifest["name"] !== PACKAGE) return undefined;
  const version = manifest["version"];
  return typeof version === "string" && semver.valid(version) !== null ? version : undefined;
}

/** The range `package.json` asks for. */
function declaredIn(folder: string): string | undefined {
  const manifest = readJsonFile(join(folder, "package.json"));
  if (!isRecord(manifest)) return undefined;
  for (const section of ["devDependencies", "dependencies"]) {
    const range = isRecord(manifest[section]) ? manifest[section][PACKAGE] : undefined;
    if (typeof range === "string") return range;
  }
  return undefined;
}

/** What the lock file records for the range, or the lowest version the range allows. */
function versionFor(folder: string, range: string, locks?: LockFileCache): string | undefined {
  const locked = readLockedVersions(folder, locks)(PACKAGE, range);
  if (locked !== undefined) return locked.name === PACKAGE && semver.valid(locked.version) !== null ? locked.version : undefined;
  return semver.validRange(range) === null ? undefined : semver.minVersion(range)?.version;
}

/**
 * The major version of TypeScript a folder compiles with: the installed one when it fits what the nearest `package.json`
 * asks for, else the locked one, else the lowest one that is allowed.
 *
 * @param dir - Folder of the tsconfig
 * @param root - Project root; folders above it are not searched
 * @param locks - Keeps the parsed lock files between calls
 * @returns The major version, or undefined when nothing tells it
 */
export function typescriptMajor(dir: string, root: string, locks?: LockFileCache): number | undefined {
  const folders = foldersUpTo(dir, root);
  const first = <T>(find: (folder: string) => T | undefined): { folder: string; value: T } | undefined => {
    for (const folder of folders) {
      const value = find(folder);
      if (value !== undefined) return { folder, value };
    }
    return undefined;
  };
  const installed = first(installedIn)?.value;
  const declared = first(declaredIn);
  const fits = installed !== undefined && (declared === undefined || semver.validRange(declared.value) === null || semver.satisfies(installed, declared.value, { includePrerelease: true }));
  const version = fits ? installed : declared === undefined ? undefined : versionFor(declared.folder, declared.value, locks);
  return version === undefined ? undefined : semver.major(version);
}

/**
 * Whether a tsconfig without a `strict` setting is strict, for the TypeScript of its folder.
 *
 * @param root - Project root
 * @param apps - Apps of a project without a root `package.json`: they decide for a tsconfig no `package.json` covers
 * @returns A test for folders; false when the version is not known
 */
export function strictByDefault(root: string, apps: readonly string[] = []): (dir: string) => boolean {
  const known = new Map<string, boolean>();
  const locks: LockFileCache = new Map();
  const isStrict = (major: number | undefined): boolean => major !== undefined && major >= STRICT_BY_DEFAULT_MAJOR;
  const decide = (dir: string): boolean => {
    const own = typescriptMajor(dir, root, locks);
    if (own !== undefined) return isStrict(own);
    if (relative(root, dir) !== "") return false;
    const majors = apps.map((app) => typescriptMajor(join(root, app), root, locks)).filter((major) => major !== undefined);
    return majors.length > 0 && majors.every(isStrict);
  };
  return (dir) => {
    const result = known.get(dir) ?? decide(dir);
    known.set(dir, result);
    return result;
  };
}
