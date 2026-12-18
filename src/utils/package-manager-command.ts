/**
 * @file src/utils/package-manager-command.ts
 * @description How to launch a package manager on every platform.
 *
 * On win32 `npm`, `yarn`, `pnpm` and `npx` are `.cmd` shims. `execFile("npm")` cannot find them (ENOENT, which is what
 * `muraqib resolve` printed), and current Node refuses to launch a `.cmd` file without a shell (EINVAL). So on win32 the
 * helper returns the `.cmd` name and `shell: true`. `bun` ships a real `.exe`, so it needs neither.
 *
 * With `shell: true` the arguments are joined without quoting: pass only fixed, trusted arguments (`install`,
 * `run test`, ...), never user input.
 */

/** Package managers (and `npx`) whose win32 launcher is a `.cmd` shim. */
const CMD_SHIMS: ReadonlySet<string> = new Set(["npm", "npx", "yarn", "pnpm"]);

/** What to hand to `execFile`/`execFileSync`/`spawn`. */
export interface ManagerCommand {
  command: string;
  /** True only for a `.cmd` shim on win32. */
  shell: boolean;
}

/**
 * The executable name and shell flag for a package-manager command.
 *
 * @param name - `npm`, `npx`, `yarn`, `pnpm`, `bun`, or any other command (returned unchanged)
 * @param platform - Defaults to `process.platform`; a parameter so tests can check win32 on Linux
 */
export function managerCommand(name: string, platform: NodeJS.Platform = process.platform): ManagerCommand {
  if (platform === "win32" && CMD_SHIMS.has(name)) return { command: `${name}.cmd`, shell: true };
  return { command: name, shell: false };
}
