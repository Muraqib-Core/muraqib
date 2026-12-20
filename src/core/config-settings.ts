/**
 * Declarative setting rules for tsconfig.json and package.json.
 */
import { readJsonFile, readDirEntries } from "../shared/fs-safe.js";
import { join } from "node:path";
import type { readCompilerOptions } from "./helpers/tsconfig-parser.js";
import type { ConfigIssue } from "./config-types.js";
import { FALLBACK_ENGINES_NODE, suggestNodeEngines } from "../agent-v2/fix/engines-range.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type CompilerOptions = ReturnType<typeof readCompilerOptions>;

/** Folders never searched for the packages of a repository: dependencies, VCS data and build output. */
const PACKAGE_SEARCH_SKIP: ReadonlySet<string> = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".turbo", ".cache", "vendor"]);
/** How many folders below the root are searched for another `package.json` with a test script. */
const PACKAGE_SEARCH_DEPTH = 3;

/**
 * Whether a package inside the project (an app of a monorepo that is not a declared workspace, `apps/web/package.json`)
 * defines a real `test` script, so a root `package.json` without one only coordinates and does not describe the project.
 */
function nestedPackageHasTestScript(projectRoot: string | undefined): boolean {
  if (projectRoot === undefined) return false;
  const visit = (relative: string, depth: number): boolean =>
    readDirEntries(join(projectRoot, relative)).some((entry) => {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isFile() && entry.name === "package.json" && relative !== "") {
        const manifest = readJsonFile(join(projectRoot, child));
        const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
        const test = isRecord(scripts) ? scripts["test"] : undefined;
        return typeof test === "string" && !test.includes("no test specified");
      }
      return entry.isDirectory() && depth < PACKAGE_SEARCH_DEPTH && !PACKAGE_SEARCH_SKIP.has(entry.name) && visit(child, depth + 1);
    });
  return visit("", 0);
}

/** A declarative check on a parsed config file: when `isViolated` holds, `issue` (and `report`) are emitted. */
interface SettingRule<Source> {
  issue: Omit<ConfigIssue, "type">;
  report?: string;
  isViolated: (source: Source, projectRoot?: string) => boolean;
  /** Builds the suggestion from the project instead of using the fixed text in `issue`. */
  suggest?: (projectRoot: string) => string;
}

/**
 * Suggestion text for a missing `engines.node`: the range the agent fixer would write
 * ({@link suggestNodeEngines}), with where it came from. When it is only the default, it says so.
 */
export function enginesSuggestion(projectRoot: string): string {
  const { range, derived, source } = suggestNodeEngines(projectRoot);
  const add = `Add "engines": { "node": "${range}" } to package.json`;
  return derived
    ? `${add} (derived from ${source}, which needs Node.js ${range})`
    : `${add}. This range is a default (${FALLBACK_ENGINES_NODE}), NOT derived from your dependencies: ${source}. Check which Node.js versions you actually support before you keep it.`;
}

export const TSCONFIG_RULES: readonly SettingRule<CompilerOptions>[] = [
  {
    issue: {
      file: "tsconfig.json",
      setting: "strict",
      severity: "medium",
      message: "TypeScript strict mode is disabled",
      suggestion: 'Enable strict mode: "strict": true in compilerOptions',
    },
    report: "⚠️ TypeScript strict mode disabled",
    isViolated: (options) => !options?.strict,
  },
  {
    issue: {
      file: "tsconfig.json",
      setting: "noImplicitAny",
      severity: "high",
      message: "Implicit 'any' types allowed",
      suggestion: 'Set "noImplicitAny": true to catch type errors early',
    },
    report: "⚠️ Implicit any types allowed in TypeScript",
    isViolated: (options) => options?.noImplicitAny === false,
  },
];

export type PackageJson = Record<string, unknown>;

/** Reads `pkg[field]` as a record, or `undefined` when it is absent or not an object. */
export function recordField(pkg: PackageJson, field: string): Record<string, unknown> | undefined {
  const value = pkg[field];
  return isRecord(value) ? value : undefined;
}

export const PACKAGE_RULES: readonly SettingRule<PackageJson>[] = [
  {
    issue: {
      file: "package.json",
      setting: "description",
      severity: "low",
      message: "Missing package description",
      suggestion: "Add a description field to package.json",
    },
    isViolated: (pkg) => !pkg["description"],
  },
  {
    issue: {
      file: "package.json",
      setting: "license",
      severity: "low",
      message: "Missing license field",
      suggestion: 'Add a license field (e.g., "MIT", "ISC", "Apache-2.0")',
    },
    isViolated: (pkg) => !pkg["license"],
  },
  {
    issue: {
      file: "package.json",
      setting: "engines.node",
      severity: "medium",
      message: "Node.js version not specified",
      suggestion: 'Add "engines": { "node": ">=18.0.0" } to package.json',
    },
    isViolated: (pkg) => !recordField(pkg, "engines")?.["node"],
    suggest: enginesSuggestion,
  },
  {
    issue: {
      file: "package.json",
      setting: "scripts.test",
      severity: "medium",
      message: "No test script defined",
      suggestion: 'Add "test" script to scripts section',
    },
    report: "⚠️ No test script in package.json",
    isViolated: (pkg, projectRoot) => !recordField(pkg, "scripts")?.["test"] && !nestedPackageHasTestScript(projectRoot),
  },
];

/** Applies every violated rule, recording its issue (typed `missing_config`/`unsafe_setting`) and report. */
export function applyRules<Source>(
  rules: readonly SettingRule<Source>[],
  source: Source,
  type: ConfigIssue["type"],
  issues: ConfigIssue[],
  reports: string[],
  projectRoot?: string
): void {
  for (const rule of rules) {
    if (!rule.isViolated(source, projectRoot)) continue;
    const suggestion = rule.suggest !== undefined && projectRoot !== undefined ? rule.suggest(projectRoot) : rule.issue.suggestion;
    issues.push({ type, ...rule.issue, suggestion });
    if (rule.report !== undefined) reports.push(rule.report);
  }
}
