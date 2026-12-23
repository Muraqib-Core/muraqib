/**
 * Predicts whether an installed hook will find Muraqib when git runs it later, so `hook install` can say so up front
 * instead of leaving every commit unchecked.
 */
import fs from "fs";
import path from "path";
import { toPosix } from "../shared/paths.js";

/**
 * Folders package runners add to PATH only while their command runs: `node_modules/.bin` (npx and its cache,
 * `npm run`, pnpm dlx, bunx) and the `yarn dlx` folder. A later `git commit` does not have them.
 */
function isTemporaryPathEntry(dir: string, env: NodeJS.ProcessEnv): boolean {
  const berry = env["BERRY_BIN_FOLDER"];
  if (berry !== undefined && path.resolve(dir) === path.resolve(berry)) return true;
  return /(?:^|\/)node_modules\/\.bin\/?$/i.test(toPosix(dir));
}

function isExecutableFile(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Mirrors the lookup of the generated hook block: the project binary, then `command -v muraqib`.
 *
 * @param gitRoot - Repository root, the directory git runs hooks from
 * @param bin - Project-local binary path written into the hook, relative to `gitRoot`
 * @param env - Environment whose PATH is searched
 * @param platform - Default `process.platform`; a parameter so tests can check win32 on Linux
 * @returns Whether the hook will find Muraqib
 */
export function canHookRunMuraqib(
  gitRoot: string,
  bin: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (isExecutableFile(path.resolve(gitRoot, bin))) return true;
  // The hook runs under `sh` (Git Bash on Windows), which does not find a `.cmd` shim by its bare name.
  const names = platform === "win32" ? ["muraqib", "muraqib.exe"] : ["muraqib"];
  return (env["PATH"] ?? "")
    .split(path.delimiter)
    .filter((dir) => dir !== "" && !isTemporaryPathEntry(dir, env))
    .some((dir) => names.some((name) => isExecutableFile(path.resolve(gitRoot, dir, name))));
}
