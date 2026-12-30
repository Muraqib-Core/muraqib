/**
 * Which packages of a project were checked: the apps of a project without a `package.json` at the root, or the packages
 * the settings checks did not look at because there is one, so a monorepo that passes with problems in its packages does
 * not hide it. It is information only: it adds no issue and changes no count, score or exit code.
 */
import { workspaceMembers } from "../shared/workspaces.js";
import { findApps, ROOT_APP } from "../utils/find-apps.js";
import { loadIgnoreMatcher } from "../utils/muraqib-ignore.js";

/** The modules that read the settings of the root package only. */
const ROOT_ONLY_MODULES: readonly string[] = ["compatibility-guard", "config-guard"];

/** Packages named on the text line; the rest are counted. The JSON report lists all of them. */
const PACKAGES_SHOWN = 3;

/** Apps named on the text line; the rest are counted. The JSON report lists all of them. */
const APPS_SHOWN = 6;

/** Packages whose `package.json` and `tsconfig.json` were not checked, and the modules that ran without looking at them. */
export interface UncheckedPackages {
  /** Folders relative to the project root, `/` separated and sorted. */
  packages: string[];
  modules: string[];
}

/** The first `shown` names, and how many are left: `a, b, c and 2 more`. */
function nameList(names: readonly string[], shown: number): string {
  const more = names.length - shown;
  return `${names.slice(0, shown).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * The apps of a project whose root has no `package.json` (`backend`, `frontend`), which are checked one by one. Apps in
 * `.muraqibignore` are left out.
 *
 * @param projectRoot - Project root
 * @returns Folders relative to the root, sorted; undefined when the root is the app or there is none
 */
export function findProjectApps(projectRoot: string): string[] | undefined {
  const found = findApps(projectRoot);
  if (found.includes(ROOT_APP)) return undefined;
  const isIgnored = loadIgnoreMatcher(projectRoot);
  const apps = found.filter((app) => isIgnored?.(`${app}/package.json`) !== true);
  return apps.length === 0 ? undefined : apps;
}

/**
 * The report line: `Apps found: backend, frontend`.
 *
 * @param apps - What {@link findProjectApps} returned
 * @returns The line, or undefined when there is nothing to say
 */
export function formatProjectApps(apps: readonly string[] | undefined): string | undefined {
  return apps === undefined ? undefined : `Apps found: ${nameList(apps, APPS_SHOWN)}`;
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
  return `ℹ️ ${packages.length} ${packages.length === 1 ? "package" : "packages"} not checked by ${modules.join(", ")}: ${nameList(packages, PACKAGES_SHOWN)}`;
}
