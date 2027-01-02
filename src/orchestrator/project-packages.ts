/**
 * Which packages of a project were checked: the apps of a project without a `package.json` at the root, or the packages
 * the settings checks did not look at because there is one, so a monorepo that passes with problems in its packages does
 * not hide it. It is information only: it adds no issue and changes no count, score or exit code.
 */
import { join } from "node:path";
import { outsideProjectCheck } from "../shared/fs-safe.js";
import { workspaceMembers } from "../shared/workspaces.js";
import { findApps, isFileInside, ROOT_APP } from "../utils/find-apps.js";
import { loadIgnoreMatcher } from "../utils/muraqib-ignore.js";

/** The modules that read the settings of the root package only, unless they are given the nested packages too. */
const ROOT_ONLY_MODULES: readonly string[] = ["compatibility-guard", "config-guard"];

/** What the line tells a user who ran without the option. */
const WORKSPACES_HINT = "use --workspaces";

/** Why a package is still on the line with the option: {@link findCheckablePackages} leaves out nothing else. */
const NOT_READ_REASON = "linked outside the project, or a broken link";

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
 * The packages below a root that has a `package.json` itself: folders with a `package.json` up to two levels deep, and
 * the declared workspaces at any depth. Packages in `.muraqibignore` are left out. The "not checked" line and
 * `--workspaces` both start from this list, so what one names the other checks.
 */
function findNestedPackages(projectRoot: string): string[] {
  const apps = findApps(projectRoot);
  if (!apps.includes(ROOT_APP)) return [];
  const isIgnored = loadIgnoreMatcher(projectRoot);
  return [...new Set([...apps, ...workspaceMembers(projectRoot)])]
    .filter((app) => app !== ROOT_APP && isIgnored?.(`${app}/package.json`) !== true)
    .sort();
}

/**
 * The nested packages `--workspaces` checks. A declared workspace can be a link, so a package whose `package.json` is
 * not a file inside the project is left out: it is never read, and {@link findUncheckedPackages} keeps naming it.
 *
 * @param projectRoot - Project root
 * @returns Folders relative to the root, `/` separated and sorted; empty when the root has no `package.json` (every app
 * is checked then)
 */
export function findCheckablePackages(projectRoot: string): string[] {
  const isOutside = outsideProjectCheck(projectRoot);
  return findNestedPackages(projectRoot).filter((name) => isFileInside(join(projectRoot, name, "package.json"), isOutside));
}

/**
 * Finds the nested packages that a settings check did not look at.
 *
 * @param projectRoot - Project root
 * @param ranModules - Names of the modules that ran
 * @param checkedPackages - Packages those checks were given (`--workspaces`)
 * @returns The packages that were not checked, and the modules that ran without them; undefined when there are none,
 * when the root has no `package.json` (every app is checked then), or when none of the modules ran
 */
export function findUncheckedPackages(projectRoot: string, ranModules: Iterable<string>, checkedPackages: readonly string[] = []): UncheckedPackages | undefined {
  const ran = new Set(ranModules);
  const modules = ROOT_ONLY_MODULES.filter((name) => ran.has(name));
  if (modules.length === 0) return undefined;
  const checked = new Set(checkedPackages);
  const packages = findNestedPackages(projectRoot).filter((name) => !checked.has(name));
  return packages.length === 0 ? undefined : { packages, modules };
}

/**
 * The text-report line: `ℹ️ 2 packages not checked by compatibility-guard, config-guard (use --workspaces): apps/web,
 * packages/api`. In a run with the option it says why these packages are still left out.
 *
 * @param unchecked - What {@link findUncheckedPackages} returned
 * @param workspaces - Whether the run had `--workspaces`
 * @returns The line, or undefined when there is nothing to say
 */
export function formatUncheckedPackages(unchecked: UncheckedPackages | undefined, workspaces = false): string | undefined {
  if (unchecked === undefined) return undefined;
  const { packages, modules } = unchecked;
  return `ℹ️ ${packages.length} ${packages.length === 1 ? "package" : "packages"} not checked by ${modules.join(", ")} (${workspaces ? NOT_READ_REASON : WORKSPACES_HINT}): ${nameList(packages, PACKAGES_SHOWN)}`;
}
