import * as fs from "node:fs";
import * as path from "node:path";
import { readCompilerOptions } from "./tsconfig-parser.js";

interface Aliases {
  /** Directory that `paths` targets are relative to. */
  base: string;
  paths: Array<[string, string[]]>;
}

function aliasesOf(configPath: string): Aliases | undefined {
  let options: Record<string, unknown> | undefined;
  try {
    options = readCompilerOptions(configPath);
  } catch {
    return undefined;
  }
  const paths = options?.["paths"];
  if (typeof paths !== "object" || paths === null) return undefined;
  const baseUrl = options?.["baseUrl"];
  return {
    base: path.resolve(path.dirname(configPath), typeof baseUrl === "string" ? baseUrl : "."),
    paths: Object.entries(paths).map(([key, targets]): [string, string[]] => [
      key,
      Array.isArray(targets) ? targets.filter((t): t is string => typeof t === "string") : [],
    ]),
  };
}

/**
 * Turns an aliased specifier (`src/a.js`, `@/lib/x`) into relative candidates, using `compilerOptions.paths`
 * of the nearest `tsconfig.json` between the importing file and `root`.
 *
 * @param root - Project root; no configuration above it is read
 * @returns For a file and a specifier, the specifiers to try instead (empty when no alias matches)
 */
export function createAliasExpander(root: string): (fromFile: string, specifier: string) => string[] {
  const top = path.resolve(root);
  const cache = new Map<string, Aliases | undefined>();

  const nearest = (dir: string): Aliases | undefined => {
    if (cache.has(dir)) return cache.get(dir);
    const config = path.join(dir, "tsconfig.json");
    const parent = path.dirname(dir);
    const own = fs.existsSync(config) ? aliasesOf(config) : undefined;
    const found = own ?? (dir === top || parent === dir ? undefined : nearest(parent));
    cache.set(dir, found);
    return found;
  };

  return (fromFile, specifier) => {
    if (specifier.startsWith(".") || specifier.startsWith("/")) return [];
    const from = path.dirname(path.resolve(fromFile));
    const aliases = nearest(from);
    if (!aliases) return [];
    for (const [pattern, targets] of aliases.paths) {
      const [prefix = "", suffix] = pattern.split("*");
      const matches =
        suffix === undefined
          ? specifier === pattern
          : specifier.length >= prefix.length + suffix.length && specifier.startsWith(prefix) && specifier.endsWith(suffix);
      if (!matches) continue;
      const middle = suffix === undefined ? "" : specifier.slice(prefix.length, specifier.length - suffix.length);
      return targets.map((target) => {
        const relative = path.relative(from, path.resolve(aliases.base, target.split("*").join(middle)));
        const posix = relative.split(path.sep).join("/");
        return posix.startsWith(".") ? posix : `./${posix}`;
      });
    }
    return [];
  };
}
