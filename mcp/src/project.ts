/**
 * The one folder this server may audit, and the paths inside it.
 */
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** Resolves a folder through its links; throws when it is missing or not a folder. */
function realFolder(path: string, shown: string): string {
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    throw new Error(`No such folder: ${shown}`);
  }
  if (!statSync(real).isDirectory()) throw new Error(`Not a folder: ${shown}`);
  return real;
}

/**
 * The project root from the command line.
 *
 * @param args - `[]` or `["--project", dir]`
 * @returns The real path of the root (the working directory without `--project`)
 */
export function projectRoot(args: readonly string[]): string {
  if (args.length === 0) return realFolder(process.cwd(), ".");
  const [flag, dir, ...rest] = args;
  if ((flag !== "--project" && flag !== "-p") || dir === undefined || rest.length > 0) {
    throw new Error("Usage: muraqib-mcp [--project <dir>]");
  }
  return realFolder(resolve(dir), dir);
}

/**
 * A folder inside the root, for a path chosen by the model.
 *
 * @param root - Real path of the project root
 * @param path - Path relative to the root
 * @returns The real path of the folder
 * @throws When the path is absolute, or it (or a link on the way) leaves the root
 */
export function insideRoot(root: string, path: string): string {
  const outside = (): Error => new Error(`Refused: "${path}" is outside the project. Use a path relative to the project root.`);
  if (isAbsolute(path)) throw outside();
  const real = realFolder(resolve(root, path), path);
  const rel = relative(root, real);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw outside();
  return real;
}
