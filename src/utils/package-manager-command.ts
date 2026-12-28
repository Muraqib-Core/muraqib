/**
 * @file src/utils/package-manager-command.ts
 * @description How to launch a package manager, or another program, on every platform.
 *
 * On win32 `npm`, `npx`, `yarn` and `pnpm` are usually `.cmd` shims: `execFile("npm")` cannot find them (ENOENT, which is
 * what `muraqib resolve` printed), and current Node refuses to launch a `.cmd` file without a shell (EINVAL). Some
 * installs ship a real `.exe` instead (standalone pnpm, bun's own installer) and some a `.cmd` shim for bun (bun from
 * npm). So on win32 the launcher is looked up on `PATH` and launched by its full path.
 *
 * A bare `npm.cmd` must never reach `cmd.exe`: it searches the current folder before `PATH`, and the current folder is
 * the audited project, whose own `npm.cmd` would then be executed.
 *
 * The same holds for any bare program name: win32 looks in the child's working folder first, so `git`, `docker` and
 * `trivy` go through {@link programPath}.
 */

import { statSync } from "node:fs";
import path from "node:path";

/** Commands that are resolved on `PATH` on win32. */
const MANAGERS: ReadonlySet<string> = new Set(["npm", "npx", "yarn", "pnpm", "bun"]);

/** Launcher extensions in the order of the default win32 `PATHEXT`. */
const EXTENSIONS = [".com", ".exe", ".bat", ".cmd"] as const;

/** What to hand to `execFile`/`execFileSync`/`spawn`, after {@link commandLine}. */
export interface ManagerCommand {
  /** Full path of the launcher; quoted when it needs a shell. */
  command: string;
  /** True only for a `.cmd` / `.bat` shim on win32. */
  shell: boolean;
}

/** Replaceable lookups, so tests can check win32 on Linux. */
export interface ManagerLookup {
  env?: NodeJS.ProcessEnv;
  isFile?: (file: string) => boolean;
  /** Path of the running Node binary; `npm` and `npx` are installed next to it. */
  execPath?: string;
}

function isRegularFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Absolute `PATH` folders (the variable is `Path` on Windows); relative entries would again mean "inside the project". */
function pathFolders(env: NodeJS.ProcessEnv): string[] {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  const value = key === undefined ? "" : (env[key] ?? "");
  return value.split(";").map((folder) => folder.replace(/"/g, "")).filter((folder) => path.win32.isAbsolute(folder));
}

/**
 * The executable and shell flag for a package-manager command.
 *
 * @param name - `npm`, `npx`, `yarn`, `pnpm`, `bun`, or any other command (returned unchanged)
 * @param platform - Defaults to `process.platform`; a parameter so tests can check win32 on Linux
 * @param lookup - See {@link ManagerLookup}
 * @returns On win32, the launcher found on `PATH`; when there is none, a path that does not exist, so the launch fails
 *   with ENOENT instead of running a file from the current folder
 */
export function managerCommand(name: string, platform: NodeJS.Platform = process.platform, lookup: ManagerLookup = {}): ManagerCommand {
  if (platform !== "win32" || !MANAGERS.has(name)) return { command: name, shell: false };
  const isFile = lookup.isFile ?? isRegularFile;
  const nodeFolder = path.win32.dirname(lookup.execPath ?? process.execPath);
  for (const folder of [...pathFolders(lookup.env ?? process.env), nodeFolder]) {
    for (const extension of EXTENSIONS) {
      const file = path.win32.join(folder, `${name}${extension}`);
      if (!isFile(file)) continue;
      return extension === ".cmd" || extension === ".bat" ? { command: `"${file}"`, shell: true } : { command: file, shell: false };
    }
  }
  return { command: path.win32.join(nodeFolder, `${name}.exe`), shell: false };
}

/**
 * The program to hand to `execFile` / `spawn` without a shell, for a command that is not a package manager.
 *
 * @param name - `git`, `docker`, `trivy`, ...
 * @param platform - Defaults to `process.platform`; a parameter so tests can check win32 on Linux
 * @param lookup - See {@link ManagerLookup}
 * @returns On win32, the `.com` or `.exe` found on `PATH`; when there is none, a path that does not exist, so the launch
 *   fails with ENOENT instead of running a file from the current folder. Elsewhere, `name`
 */
export function programPath(name: string, platform: NodeJS.Platform = process.platform, lookup: ManagerLookup = {}): string {
  if (platform !== "win32") return name;
  const isFile = lookup.isFile ?? isRegularFile;
  const nodeFolder = path.win32.dirname(lookup.execPath ?? process.execPath);
  for (const folder of pathFolders(lookup.env ?? process.env)) {
    for (const extension of [".com", ".exe"]) {
      const file = path.win32.join(folder, `${name}${extension}`);
      if (isFile(file)) return file;
    }
  }
  return path.win32.join(nodeFolder, `${name}.exe`);
}

/**
 * The command and argument list to pass to `spawn` / `execFile`. With a shell, everything goes into the command line and
 * the list is empty: Node deprecates a shell with a separate argument list (DEP0190) because it joins them unquoted.
 *
 * @param launcher - Result of {@link managerCommand}
 * @param args - Fixed, trusted arguments (`install`, `run test`, ...), never user input: a shell does not quote them
 */
export function commandLine(launcher: ManagerCommand, args: readonly string[]): { command: string; args: string[] } {
  if (!launcher.shell) return { command: launcher.command, args: [...args] };
  return { command: [launcher.command, ...args].join(" "), args: [] };
}
