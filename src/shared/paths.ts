import path from "node:path";
import { fileURLToPath } from "node:url";

/** The subset of `node:path` these helpers need; `path.win32` and `path.posix` both fit, so tests can run either on any OS. */
export type PathApi = Pick<typeof path, "relative" | "isAbsolute" | "sep" | "resolve" | "normalize">;

/**
 * Converts a platform-specific path to forward slashes, for stable comparison and reporting.
 *
 * @param value - Path using `path.sep` or backslashes
 * @returns The same path with `/` separators
 */
export function toPosix(value: string): string {
  return value.split(path.sep).join("/").replace(/\\/g, "/");
}

/**
 * Path from `from` to `to` written with `/` on every OS, so a report reads the same on Windows and Linux.
 *
 * @param from - Directory the result is relative to
 * @param to - Target path
 * @param pathApi - Path flavour (default: the host's); a parameter so tests can check `path.win32` on Linux
 * @returns The relative path with `/` separators ("" when both are the same place)
 */
export function relativePosix(from: string, to: string, pathApi: PathApi = path): string {
  return pathApi.relative(from, to).replace(/\\/g, "/");
}

/**
 * Whether `target` is `root` itself or lies inside it (lexically, symlinks are not resolved).
 * With `path.win32` the comparison ignores case, as the Windows file system does.
 *
 * @param root - Directory that must contain the target
 * @param target - Absolute or relative path to check
 * @param pathApi - Path flavour (default: the host's); a parameter so tests can check `path.win32` on Linux
 * @returns True when the target does not escape the root
 */
export function isWithinRoot(root: string, target: string, pathApi: PathApi = path): boolean {
  const relative = pathApi.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(relative));
}

/**
 * Whether a module is the script `node` was started with (`import.meta.url` against `process.argv[1]`).
 * Comparing `file://` URLs as strings breaks on Windows (drive-letter case, `%20`, backslashes), so both sides are
 * turned into paths and compared with the platform's own rules.
 *
 * @param moduleUrl - `import.meta.url` of the module
 * @param argv1 - `process.argv[1]` (undefined when there is none)
 * @param platform - Default `process.platform`; a parameter so tests can check win32 on Linux
 */
export function isMainModule(moduleUrl: string, argv1: string | undefined, platform: NodeJS.Platform = process.platform): boolean {
  if (argv1 === undefined || argv1 === "") return false;
  const api = platform === "win32" ? path.win32 : path.posix;
  let modulePath: string;
  try {
    modulePath = fileURLToPath(moduleUrl, { windows: platform === "win32" });
  } catch {
    return false;
  }
  const a = api.resolve(modulePath);
  const b = api.resolve(argv1);
  return platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}
