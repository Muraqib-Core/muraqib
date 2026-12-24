/**
 * Reading `pnpm-lock.yaml` (lockfileVersion 5.x, 6.0 and 9.0).
 */
import { parseAllDocuments } from "yaml";

/** A package as a lock file records it: its real name and exact version. */
export interface LockedPackage {
  name: string;
  version: string;
}

/** Importer keys that only appear in the document describing pnpm itself, not the project. */
const ENV_SECTIONS: ReadonlySet<string> = new Set(["configDependencies", "packageManagerDependencies"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEnvDocument(document: Record<string, unknown>): boolean {
  const importers = document["importers"];
  if (!isRecord(importers)) return false;
  const sections = Object.values(importers).flatMap((importer) => (isRecord(importer) ? Object.keys(importer) : []));
  return sections.length > 0 && sections.every((section) => ENV_SECTIONS.has(section));
}

/**
 * The documents of a lock file that describe the project. pnpm 11 writes a separate leading document
 * for its own binaries and config dependencies; those are not project dependencies.
 *
 * @param content - Raw lock file text
 * @returns Parsed documents, with every scalar kept as a string
 */
export function pnpmDocuments(content: string): Array<Record<string, unknown>> {
  const documents: Array<Record<string, unknown>> = [];
  try {
    // `uniqueKeys` is quadratic on the large maps of a lock file.
    for (const document of parseAllDocuments(content, { schema: "failsafe", uniqueKeys: false })) {
      const value: unknown = document.toJS();
      if (isRecord(value) && !isEnvDocument(value)) documents.push(value);
    }
  } catch {
    return [];
  }
  return documents;
}

/** Name and version from a `packages:` key: `name@1.0.0(peers)` (v6, v9) or `name/1.0.0_peers` (v5). */
export function packageFromKey(key: string): LockedPackage | undefined {
  const bare = key.replace(/^\//, "").replace(/\(.*$/, "");
  // v5 peer suffixes can contain `@`, so try the slash form before the `name@version` form.
  const match = /^(.+)\/(\d+\.[^/_@]*)(?:_.*)?$/.exec(bare) ?? /^(@?[^@]+)@(\d[^/:]*)$/.exec(bare);
  if (match === null) return undefined;
  return { name: match[1] ?? "", version: match[2] ?? "" };
}

/**
 * Every package listed in the `packages:` section. Git, URL and custom-registry entries take their name
 * and version from the entry's own fields; local directories are left out.
 *
 * @param content - Raw lock file text
 * @returns Packages, possibly with several versions of one name
 */
export function readPnpmPackages(content: string): LockedPackage[] {
  const found: LockedPackage[] = [];
  for (const document of pnpmDocuments(content)) {
    const packages = document["packages"];
    if (!isRecord(packages)) continue;
    for (const [key, entry] of Object.entries(packages)) {
      const fields = isRecord(entry) ? entry : {};
      const resolution = fields["resolution"];
      if (isRecord(resolution) && resolution["directory"] !== undefined) continue;

      const version = fields["version"];
      if (typeof version !== "string") {
        const parsed = packageFromKey(key);
        if (parsed !== undefined) found.push(parsed);
        continue;
      }
      const name = fields["name"];
      const keyName = /^\/?(@?[^@]+)@/.exec(key)?.[1];
      const resolvedName = typeof name === "string" ? name : keyName;
      if (resolvedName !== undefined) found.push({ name: resolvedName, version });
    }
  }
  return found;
}
