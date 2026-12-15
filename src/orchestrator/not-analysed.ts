/**
 * Tells the reader which project source files a module did NOT look at, so "ok" is never read as "clean" when a module
 * has analysed nothing of the project's main language (a plain JavaScript project audited by `async-guard`, whose rules
 * are written for TypeScript). It is information only: it adds no issue, changes no severity, count or exit code.
 */
import { ASYNC_RULE_EXTENSIONS } from "../core/async-guard.js";
import { hasTypeScriptTwin } from "../core/security-patterns/scan-paths.js";
import { DEAD_CODE_RULE_ENABLED_EXTENSIONS } from "../rules/dead-code-guard.js";
import { listProjectFiles } from "../utils/file-scanner.js";
import { loadIgnoreMatcher } from "../utils/muraqib-ignore.js";
import { extensionOf } from "../utils/rule-extensions.js";

/** The JavaScript and TypeScript extensions that count as project source (without the dot). */
const SOURCE_EXTENSIONS: readonly string[] = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];

/**
 * The modules that read only some of the source extensions, with the extensions each reads. A module that reads every
 * source extension (`secret-guard`, `security-patterns-guard`) is not listed: it has nothing to report here. A module
 * that reads a different kind of file (`react-guard` reads components only) is not listed either: "not read" would be
 * true of every `.ts` file and say nothing.
 */
const MODULE_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  "async-guard": ASYNC_RULE_EXTENSIONS,
  "dead-code-guard": DEAD_CODE_RULE_ENABLED_EXTENSIONS,
};

/** How many project source files one module did not analyse, in total and per extension (without the dot). */
export interface NotAnalysedModule {
  files: number;
  extensions: Record<string, number>;
}

/** Module name to what it did not analyse. Only modules with at least one such file are present. */
export type NotAnalysedSummary = Record<string, NotAnalysedModule>;

/**
 * Counts, per module that ran, the project source files that exist but are not on the module's extension list.
 * Files are found by name only (nothing is opened). The listing is the one the guards use (ignored folders, `.d.ts`,
 * `.min.js`, `public/` assets and test files are left out), files listed in `.muraqibignore` are left out, and a
 * JavaScript file that sits next to a TypeScript file of the same name (its compiled output) is left out.
 *
 * @param projectRoot - Project root
 * @param ranModules - Names of the modules that ran (other names are ignored)
 * @returns The counts per module, or `undefined` when no module left a file unread
 */
export function findNotAnalysed(projectRoot: string, ranModules: Iterable<string>): NotAnalysedSummary | undefined {
  const tracked = [...new Set(ranModules)].filter((name) => Object.hasOwn(MODULE_EXTENSIONS, name)).sort();
  if (tracked.length === 0) return undefined;
  const listed = listProjectFiles(projectRoot, SOURCE_EXTENSIONS);
  const known = new Set(listed.map((file) => file.relativePath));
  const isIgnored = loadIgnoreMatcher(projectRoot);
  const counts = new Map<string, Map<string, number>>();
  for (const { relativePath } of listed) {
    if (isIgnored?.(relativePath) === true || hasTypeScriptTwin(relativePath, known)) continue;
    const extension = extensionOf(relativePath);
    for (const name of tracked) {
      if (MODULE_EXTENSIONS[name]?.includes(extension) !== false) continue;
      const perExtension = counts.get(name) ?? new Map<string, number>();
      perExtension.set(extension, (perExtension.get(extension) ?? 0) + 1);
      counts.set(name, perExtension);
    }
  }
  if (counts.size === 0) return undefined;
  const summary: NotAnalysedSummary = {};
  for (const [name, perExtension] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    const extensions = Object.fromEntries([...perExtension].sort(([a], [b]) => a.localeCompare(b)));
    summary[name] = { files: [...perExtension.values()].reduce((sum, count) => sum + count, 0), extensions };
  }
  return summary;
}

/**
 * Text-report lines for a summary: modules with the same per-extension counts share one line, such as
 * `12 .js file(s) not analysed by async-guard, dead-code-guard` or `12 .js, 3 .mjs file(s) not analysed by async-guard`.
 *
 * @param summary - What {@link findNotAnalysed} returned
 * @returns One line per group, in module-name order; empty when `summary` is `undefined`
 */
export function formatNotAnalysedLines(summary: NotAnalysedSummary | undefined): string[] {
  if (summary === undefined) return [];
  const groups = new Map<string, { counts: string; modules: string[] }>();
  for (const [name, entry] of Object.entries(summary)) {
    const counts = Object.entries(entry.extensions)
      .map(([extension, count]) => `${count} .${extension}`)
      .join(", ");
    const group = groups.get(counts) ?? { counts, modules: [] };
    group.modules.push(name);
    groups.set(counts, group);
  }
  return [...groups.values()].map((group) => `${group.counts} file(s) not analysed by ${group.modules.join(", ")}`);
}
