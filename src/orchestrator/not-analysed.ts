/**
 * Tells the reader which project source files a module did NOT look at, so "ok" is never read as "clean" when a module
 * has analysed nothing of the project's main language (a plain JavaScript project audited by `dead-code-guard`, whose
 * rules are written for TypeScript), and which rules of a module that does read a file type are not applied to it
 * (`async-guard` reads `.js` for its promise-chain rule only). It is information only: it adds no issue, changes no
 * severity, count or exit code.
 */
import { ASYNC_RULE_EXTENSIONS, ASYNC_RULE_EXTENSIONS_BY_CODE } from "../core/async-guard.js";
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

/** Modules whose rules do not all read the same extensions: rule code to the extensions it runs on. */
const MODULE_RULE_EXTENSIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  "async-guard": ASYNC_RULE_EXTENSIONS_BY_CODE,
};

function bump(counts: Map<string, Map<string, number>>, key: string, extension: string): void {
  const perExtension = counts.get(key) ?? new Map<string, number>();
  perExtension.set(extension, (perExtension.get(extension) ?? 0) + 1);
  counts.set(key, perExtension);
}

const total = (perExtension: Map<string, number>): number => [...perExtension.values()].reduce((sum, count) => sum + count, 0);
const sortedObject = (perExtension: Map<string, number>): Record<string, number> => Object.fromEntries([...perExtension].sort(([a], [b]) => a.localeCompare(b)));

/**
 * The rules of a module that is on the extension list of the files but does not run on them, per rule code (added in 1.4.2,
 * optional): `{ ASYNC_MISSING_AWAIT: { files: 120, extensions: { js: 120 } } }`.
 */
export type RulesNotApplied = Record<string, { files: number; extensions: Record<string, number> }>;

/**
 * How many project source files one module did not analyse at all, in total and per extension (without the dot), and
 * the rules that skip files the module does read. `files` is 0 when the module read every file with at least one rule.
 */
export interface NotAnalysedModule {
  files: number;
  extensions: Record<string, number>;
  rulesNotApplied?: RulesNotApplied;
}

/** Module name to what it did not analyse. Only modules with an unread file or a rule that skips a read file are present. */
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
  const skippedRules = new Map<string, Map<string, Map<string, number>>>();
  for (const { relativePath } of listed) {
    if (isIgnored?.(relativePath) === true || hasTypeScriptTwin(relativePath, known)) continue;
    const extension = extensionOf(relativePath);
    for (const name of tracked) {
      if (MODULE_EXTENSIONS[name]?.includes(extension) === false) {
        bump(counts, name, extension);
        continue;
      }
      // The module reads this file type, but some of its rules are not enabled on it.
      for (const [code, extensions] of Object.entries(MODULE_RULE_EXTENSIONS[name] ?? {})) {
        if (extensions.includes(extension)) continue;
        const perRule = skippedRules.get(name) ?? new Map<string, Map<string, number>>();
        bump(perRule, code, extension);
        skippedRules.set(name, perRule);
      }
    }
  }
  const names = [...new Set([...counts.keys(), ...skippedRules.keys()])].sort((a, b) => a.localeCompare(b));
  if (names.length === 0) return undefined;
  const summary: NotAnalysedSummary = {};
  for (const name of names) {
    const perExtension = counts.get(name) ?? new Map<string, number>();
    const entry: NotAnalysedModule = { files: total(perExtension), extensions: sortedObject(perExtension) };
    const perRule = skippedRules.get(name);
    if (perRule !== undefined) {
      entry.rulesNotApplied = Object.fromEntries(
        [...perRule].sort(([a], [b]) => a.localeCompare(b)).map(([code, byExtension]) => [code, { files: total(byExtension), extensions: sortedObject(byExtension) }]),
      );
    }
    summary[name] = entry;
  }
  return summary;
}

/**
 * Text-report lines for a summary: modules with the same per-extension counts share one line, such as
 * `12 .js file(s) not analysed by dead-code-guard` or `12 .js, 3 .mjs file(s) not analysed by dead-code-guard`; a module
 * that reads a file type with only some of its rules adds `ASYNC_MISSING_AWAIT, ... not applied to 12 .js file(s) by async-guard (its other rules do read them)`.
 *
 * @param summary - What {@link findNotAnalysed} returned
 * @returns One line per group, in module-name order; empty when `summary` is `undefined`
 */
export function formatNotAnalysedLines(summary: NotAnalysedSummary | undefined): string[] {
  if (summary === undefined) return [];
  const describe = (extensions: Record<string, number>): string =>
    Object.entries(extensions)
      .map(([extension, count]) => `${count} .${extension}`)
      .join(", ");
  const unread = new Map<string, { counts: string; modules: string[] }>();
  const partial = new Map<string, { counts: string; rules: string[]; modules: string[] }>();
  for (const [name, entry] of Object.entries(summary)) {
    if (entry.files > 0) {
      const counts = describe(entry.extensions);
      const group = unread.get(counts) ?? { counts, modules: [] };
      group.modules.push(name);
      unread.set(counts, group);
    }
    for (const [code, skipped] of Object.entries(entry.rulesNotApplied ?? {})) {
      const counts = describe(skipped.extensions);
      const key = `${name}|${counts}`;
      const group = partial.get(key) ?? { counts, rules: [], modules: [name] };
      group.rules.push(code);
      partial.set(key, group);
    }
  }
  return [
    ...[...unread.values()].map((group) => `${group.counts} file(s) not analysed by ${group.modules.join(", ")}`),
    ...[...partial.values()].map((group) => `${group.rules.join(", ")} not applied to ${group.counts} file(s) by ${group.modules.join(", ")} (its other rules do read them)`),
  ];
}
