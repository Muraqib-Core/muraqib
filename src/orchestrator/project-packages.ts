/**
 * Which packages of a project the settings checks did not look at. With a `package.json` at the root only the root is
 * checked, so a monorepo could pass with problems in its packages and the report would not say so. It is information
 * only: it adds no issue and changes no count, score or exit code.
 */
import { workspaceMembers } from "../shared/workspaces.js";
import { findApps, ROOT_APP } from "../utils/find-apps.js";
import { loadIgnoreMatcher } from "../utils/muraqib-ignore.js";

/** The modules that read the settings of the root package only. */
const ROOT_ONLY_MODULES: readonly string[] = ["compatibility-guard", "config-guard"];

/** Packages named on the text line; the rest are counted. The JSON report lists all of them. */
const PACKAGES_SHOWN = 3;

/** Packages whose `package.json` and `tsconfig.json` were not checked, and the modules that ran without looking at them. */
export interface UncheckedPackages {
  /** Folders relative to the project root, `/` separated and sorted. */
  packages: string[];
  modules: string[];
}

/**
 * Finds the nested packages that no settings check looked at: folders with a `package.json` up to two levels deep, and
 * the declared workspaces at any depth. Packages in `.muraqibignore` are left out.
 *
 * @param projectRoot - Project root
 * @param ranModules - Names of the modules that ran
 * @returns The packages, or undefined when there are none, when the root has no `package.json` (every app is checked
 * then), or when none of the modules ran
 */
export function findUncheckedPackages(projectRoot: string, ranModules: Iterable<string>): UncheckedPackages | undefined {
  const ran = new Set(ranModules);
  const modules = ROOT_ONLY_MODULES.filter((name) => ran.has(name));
  if (modules.length === 0) return undefined;
  const apps = findApps(projectRoot);
  if (!apps.includes(ROOT_APP)) return undefined;
  const isIgnored = loadIgnoreMatcher(projectRoot);
  const packages = [...new Set([...apps, ...workspaceMembers(projectRoot)])]
    .filter((app) => app !== ROOT_APP && isIgnored?.(`${app}/package.json`) !== true)
    .sort();
  return packages.length === 0 ? undefined : { packages, modules };
}

/**
 * The text-report line: `ℹ️ 2 packages not checked by compatibility-guard, config-guard: apps/web, packages/api`.
 *
 * @param unchecked - What {@link findUncheckedPackages} returned
 * @returns The line, or undefined when there is nothing to say
 */
export function formatUncheckedPackages(unchecked: UncheckedPackages | undefined): string | undefined {
  if (unchecked === undefined) return undefined;
  const { packages, modules } = unchecked;
  const more = packages.length - PACKAGES_SHOWN;
  const names = `${packages.slice(0, PACKAGES_SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `ℹ️ ${packages.length} ${packages.length === 1 ? "package" : "packages"} not checked by ${modules.join(", ")}: ${names}`;
}
