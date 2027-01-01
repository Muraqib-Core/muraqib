/**
 * Config audit: critical/optional config files, JSON validity, setting rules and env files.
 */
import { readFileSync, existsSync } from "fs";
import { outsideProjectCheck, readDirEntries } from "../shared/fs-safe.js";
import { dirname, join, relative, resolve } from "path";
import { findApps, isFileInside, realPackageFolders, ROOT_APP } from "../utils/find-apps.js";
import { recordSkippedFile } from "../utils/skipped-files.js";
import { inheritedFrom, looseReferences, readCompilerOptions, referencesTurningOff } from "./helpers/tsconfig-parser.js";
import { strictByDefault } from "./helpers/typescript-version.js";
import { WorkspaceTsconfigs, type CoveredFiles, type TsconfigProblem } from "./helpers/workspace-tsconfigs.js";
import type { ConfigAuditResult, ConfigIssue } from "./config-types.js";
import { checkEnvFiles } from "./config-env-files.js";
import { TSCONFIG_RULES, PACKAGE_RULES, applyRules, isRecord, nestedEnginesSuggestion, recordField } from "./config-settings.js";
import type { CompilerOptions, PackageJson } from "./config-settings.js";
import { stripBom } from "../shared/json-text.js";
import { toPosix } from "../shared/paths.js";

const criticalConfigs = [
  "tsconfig.json",
  "package.json",
  ".gitignore",
];
/** ESLint flat config files (ESLint 9+). */
const ESLINT_FLAT_CONFIGS = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  "eslint.config.mts",
  "eslint.config.cts",
];
/**
 * Reported when present, never requested. `.eslintignore` belongs here: ESLint works without it, and ESLint 9+ does
 * not read it unless the project opts back into eslintrc.
 */
const optionalConfigs = [
  ".eslintignore",
  ...ESLINT_FLAT_CONFIGS,
  ".eslintrc.js",
  "prettier.config.js",
  "vitest.config.ts",
  "vite.config.ts",
];

/** Extracts a message from an unknown thrown value. */
function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** True for a TypeScript source file name; declaration files (`.d.ts`) only describe JavaScript and do not count. */
function isTypeScriptSourceName(name: string): boolean {
  return /\.[cm]?tsx?$/.test(name) && !/\.d\.[cm]?ts$/.test(name);
}

/** True when the directory holds at least one TypeScript source file (not a declaration file) directly inside it. */
function hasTypeScriptFiles(dir: string): boolean {
  return readDirEntries(dir).some((d) => d.isFile() && isTypeScriptSourceName(d.name));
}

/**
 * Folders whose TypeScript files are about the project, not part of it: type tests, examples, docs, fixtures and
 * build output. A JavaScript library that only type-tests its `.d.ts` files in `test/` is still a JavaScript project.
 */
const NON_SOURCE_DIRS: ReadonlySet<string> = new Set([
  "node_modules", "dist", "build", "coverage", "out", "test", "tests", "__tests__", "example", "examples",
  "docs", "doc", "benchmark", "benchmarks", "fixtures", "types",
]);

/** How many folder levels below the project root the TypeScript source search goes. */
const TYPESCRIPT_SEARCH_DEPTH = 4;

/** True when a TypeScript source file exists below `dir`, skipping hidden and non-source folders. */
function hasTypeScriptSourceBelow(dir: string, depth: number): boolean {
  if (hasTypeScriptFiles(dir)) return true;
  if (depth <= 0) return false;
  return readDirEntries(dir).some(
    (d) =>
      d.isDirectory() &&
      !d.name.startsWith(".") &&
      !NON_SOURCE_DIRS.has(d.name) &&
      hasTypeScriptSourceBelow(join(dir, d.name), depth - 1)
  );
}

/**
 * A project is considered TypeScript when `.ts`/`.tsx` source files exist in the root or `src`, or when package.json lists
 * `typescript` and the project has TypeScript source files of its own. Declaration files, and TypeScript that only lives
 * in tests, examples or docs, do not count: a `typescript` devDependency alone does not make a JavaScript project one.
 */
function hasTypeScriptSignals(root: string, pkg: Record<string, unknown> | undefined): boolean {
  if (hasTypeScriptFiles(root) || hasTypeScriptFiles(join(root, "src"))) return true;
  for (const field of ["dependencies", "devDependencies"] as const) {
    const deps = pkg?.[field];
    if (isRecord(deps) && "typescript" in deps) return hasTypeScriptSourceBelow(root, TYPESCRIPT_SEARCH_DEPTH);
  }
  return false;
}

/** True when a `tsconfig.json` exists in a folder below `dir`. */
function hasTsconfigBelow(dir: string, depth: number): boolean {
  if (depth <= 0) return false;
  return readDirEntries(dir).some((d) => {
    if (!d.isDirectory() || d.name.startsWith(".") || NON_SOURCE_DIRS.has(d.name)) return false;
    const child = join(dir, d.name);
    return existsSync(join(child, "tsconfig.json")) || hasTsconfigBelow(child, depth - 1);
  });
}

/** A monorepo whose packages carry their own `tsconfig.json` needs none at the root. */
function isConfiguredPerWorkspace(root: string, pkg: Record<string, unknown> | undefined): boolean {
  const isWorkspaceRoot = pkg?.["workspaces"] !== undefined || existsSync(join(root, "pnpm-workspace.yaml"));
  return isWorkspaceRoot && hasTsconfigBelow(root, TYPESCRIPT_SEARCH_DEPTH);
}

/** Severity of a missing critical config; anything not listed is `high`. */
const MISSING_CONFIG_SEVERITY: Readonly<Record<string, ConfigIssue["severity"]>> = {
  ".gitignore": "medium",
};

/** Where checks record what they find. */
interface AuditSink {
  issues: ConfigIssue[];
  reports: string[];
}

/**
 * Reads package.json once. A missing file or a non-object document yields no `pkg`; a syntax error
 * is kept as `parseError` so it can be reported as invalid JSON later.
 */
function readPackageJson(root: string): { pkg: PackageJson | undefined; parseError: string | undefined } {
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) return { pkg: undefined, parseError: undefined };
  try {
    const parsed: unknown = JSON.parse(stripBom(readFileSync(packagePath, "utf-8")));
    return { pkg: isRecord(parsed) ? parsed : undefined, parseError: undefined };
  } catch (e) {
    return { pkg: undefined, parseError: errorMessage(e) };
  }
}

/**
 * The one finding about a project without any package.json. It says where Muraqib looked, not what the project is: the
 * app may be in a deeper folder.
 */
function reportNoPackageJson(sink: AuditSink): void {
  sink.issues.push({
    type: "missing_config",
    file: "package.json",
    severity: "high",
    title: "No package.json found",
    message: "No package.json in this folder or in the folders up to two levels below it, so package settings and dependencies were not checked",
    suggestion: "Pass the folder that holds your package.json with -p <path>, or create one with `npm init`",
  });
  sink.reports.push("❌ No package.json in this folder or up to two levels below it");
}

/** Records a missing critical config; a missing tsconfig is only informational for non-TypeScript projects. */
function reportMissingConfig(config: string, root: string, pkg: PackageJson | undefined, sink: AuditSink): void {
  if (config === "tsconfig.json" && isConfiguredPerWorkspace(root, pkg)) {
    sink.reports.push(`✅ ${config} is set per workspace`);
    return;
  }
  if (config === "tsconfig.json" && !hasTypeScriptSignals(root, pkg)) {
    sink.issues.push({
      type: "missing_config",
      file: config,
      severity: "low",
      message: `No ${config} found (no TypeScript signals detected, so this is only informational)`,
      suggestion: "Add a tsconfig.json if you adopt TypeScript or use editor type-checking (checkJs)",
    });
    sink.reports.push(`ℹ️ No ${config} (project does not appear to use TypeScript)`);
    return;
  }
  sink.issues.push({
    type: "missing_config",
    file: config,
    severity: MISSING_CONFIG_SEVERITY[config] ?? "high",
    message: `Critical configuration file missing: ${config}`,
    suggestion: `Create or copy ${config} to project root`,
  });
  sink.reports.push(`❌ Missing critical config: ${config}`);
}

/** Records a config file that does not parse. */
function reportInvalidJson(config: string, error: string, sink: AuditSink): void {
  sink.issues.push({
    type: "invalid_json",
    file: config,
    severity: "critical",
    message: `Invalid JSON in ${config}: ${error}`,
    suggestion: "Fix JSON syntax errors in the configuration file",
  });
  sink.reports.push(`🔴 Invalid JSON in ${config}`);
}

/**
 * Checks that an existing `.json` config parses. package.json is not re-read (its parse error was
 * captured up front); tsconfig is parsed as JSONC and its compiler options are returned for rule checks.
 */
function validateJsonConfig(
  config: string,
  configPath: string,
  packageParseError: string | undefined,
  sink: AuditSink
): CompilerOptions | undefined {
  let compilerOptions: CompilerOptions | undefined;
  try {
    if (config === "tsconfig.json") {
      // tsconfig is JSONC (comments, trailing commas) and may extend other files.
      compilerOptions = readCompilerOptions(configPath);
    } else if (packageParseError !== undefined) {
      throw new Error(packageParseError);
    } else if (config !== "package.json") {
      JSON.parse(stripBom(readFileSync(configPath, "utf-8")));
    }
    sink.reports.push(`✅ Valid JSON: ${config}`);
  } catch (e) {
    reportInvalidJson(config, errorMessage(e), sink);
  }
  return compilerOptions;
}

type ConfigFiles = ConfigAuditResult["configFiles"];

/**
 * Checks every critical config (presence, then JSON validity), recording what was found or missing.
 * @returns tsconfig's compiler options when tsconfig.json exists and parses
 */
function auditCriticalConfigs(
  root: string,
  pkg: PackageJson | undefined,
  packageParseError: string | undefined,
  sink: AuditSink,
  configFiles: ConfigFiles
): CompilerOptions | undefined {
  let compilerOptions: CompilerOptions | undefined;
  const hasPackageJson = existsSync(join(root, "package.json"));

  for (const config of criticalConfigs) {
    const configPath = join(root, config);
    if (!existsSync(configPath)) {
      configFiles.missing.push(config);
      // Without a package.json the other missing files say nothing more: one finding covers them.
      if (hasPackageJson) reportMissingConfig(config, root, pkg, sink);
      else if (config === "package.json") reportNoPackageJson(sink);
      continue;
    }
    configFiles.found.push(config);
    if (!config.endsWith(".json")) continue;
    const options = validateJsonConfig(config, configPath, packageParseError, sink);
    if (config === "tsconfig.json") compilerOptions = options;
  }
  return compilerOptions;
}

/** Notes the optional configs that are present. */
function noteOptionalConfigs(root: string, sink: AuditSink, configFiles: ConfigFiles): void {
  for (const config of optionalConfigs) {
    if (!existsSync(join(root, config))) continue;
    configFiles.found.push(config);
    sink.reports.push(`ℹ️ Found optional config: ${config}`);
  }
}

/** How many referenced configs a suggestion names. */
const MAX_NAMED_REFERENCES = 3;

/** Names joined for a suggestion: the first ones, and how many are left. */
function firstNames(names: readonly string[]): string {
  const more = names.length - MAX_NAMED_REFERENCES;
  return `${names.slice(0, MAX_NAMED_REFERENCES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** What the tsconfig rules need to know about the project. */
interface TsconfigContext {
  root: string;
  /** Whether a tsconfig in this folder is strict when it does not say: the default since TypeScript 6. */
  isStrictByDefault: (dir: string) => boolean;
}

/** The options with the default of the project's TypeScript version for a missing `strict`. */
function withStrictDefault(options: CompilerOptions, configPath: string, { isStrictByDefault }: TsconfigContext): CompilerOptions {
  return options !== undefined && options.strict === undefined && isStrictByDefault(dirname(configPath)) ? { ...options, strict: true } : options;
}

/** The suggestion for a solution file: `strict` has to be set in the referenced configs, not in the file itself. */
function strictReferencesSuggestion(root: string, loose: readonly string[]): string {
  return `Set "strict": true in the compilerOptions of ${firstNames(loose.map((file) => toPosix(relative(root, file))))}`;
}

/**
 * Applies the tsconfig rules to the parsed options of `configPath`. A solution file (only `references`, compiles nothing
 * itself) is strict when every config it references is.
 *
 * @param isReported - Referenced configs whose own `strict` finding is already in the report
 */
function checkTsconfigSettings(
  writtenOptions: CompilerOptions | undefined,
  configPath: string,
  context: TsconfigContext,
  sink: AuditSink,
  isReported: (file: string) => boolean = () => false
): void {
  // A file that failed to parse was reported as invalid JSON earlier and has nothing to check here.
  const compilerOptions = withStrictDefault(writtenOptions, configPath, context);
  if (compilerOptions === undefined) return;
  const { root, isStrictByDefault } = context;
  // The default does not count for a solution file: the configs it points to decide, with their own TypeScript version.
  const loose = writtenOptions?.strict ? undefined : looseReferences(configPath, outsideProjectCheck(root), isStrictByDefault)?.filter((file) => !isReported(file));
  const issues: ConfigIssue[] = [];
  applyRules(TSCONFIG_RULES, loose === undefined ? compilerOptions : { ...compilerOptions, strict: loose.length === 0 }, "unsafe_setting", issues, sink.reports);
  const pointsElsewhere = loose !== undefined && !loose.includes(resolve(configPath));
  sink.issues.push(...issues.map((issue) => (pointsElsewhere && issue.setting === "strict" ? { ...issue, suggestion: strictReferencesSuggestion(root, loose) } : issue)));
}

/**
 * `noImplicitAny: false` in a config that only a solution file (`files: []` with `references`, and no `compilerOptions` of
 * its own) leads to. It is a warning, not the error it is in `tsconfig.json`: these files were not read before, and a
 * project that passed keeps passing.
 */
function checkReferencedSettings(configPath: string, root: string, sink: AuditSink): void {
  const isOutside = outsideProjectCheck(root);
  if (!existsSync(configPath) || isOutside(configPath)) return;
  const rule = TSCONFIG_RULES.find(({ issue }) => issue.setting === "noImplicitAny");
  if (rule === undefined) return;
  const reported = new Set(sink.issues.filter((issue) => issue.setting === rule.issue.setting).map((issue) => resolve(root, issue.file)));
  for (const source of referencesTurningOff(configPath, "noImplicitAny", isOutside)) {
    if (reported.has(source)) continue;
    const file = toPosix(relative(root, source));
    sink.issues.push({ type: "unsafe_setting", ...rule.issue, severity: "medium", file });
    sink.reports.push(`⚠️ Implicit any types allowed in ${file}`);
  }
}

/** Applies the setting rules to the already-parsed package.json. */
function checkPackageSettings(pkg: PackageJson | undefined, sink: AuditSink, root: string): void {
  if (pkg !== undefined) {
    applyRules(PACKAGE_RULES, pkg, "missing_config", sink.issues, sink.reports, root);
    const testScript = recordField(pkg, "scripts")?.["test"];
    if (testScript) sink.reports.push(`✅ Test script found: ${String(testScript)}`);
  }
}

/** Checks the config files directly in the project root. */
function auditRoot(root: string, sink: AuditSink, configFiles: ConfigFiles): void {
  // package.json is read up front: the TypeScript signals decide how severe a missing tsconfig is.
  // package.json and tsconfig.json are each parsed exactly once and reused below.
  const { pkg, parseError } = readPackageJson(root);
  const compilerOptions = auditCriticalConfigs(root, pkg, parseError, sink, configFiles);
  noteOptionalConfigs(root, sink, configFiles);
  checkTsconfigSettings(compilerOptions, join(root, "tsconfig.json"), { root, isStrictByDefault: strictByDefault(root) }, sink);
  checkPackageSettings(pkg, sink, root);
}

/** Settings a `private` package does not need: they describe a published package. */
const PUBLISHING_SETTINGS: ReadonlySet<string> = new Set(["description", "license"]);

/** True when the app folder, or a folder above it inside the project, has the file. */
function hasInOrAbove(root: string, app: string, file: string): boolean {
  for (let dir = app; ; dir = dirname(dir)) {
    if (existsSync(join(root, dir, file))) return true;
    if (dir === ROOT_APP) return false;
  }
}

/**
 * Checks package.json and tsconfig.json of one nested app. A tsconfig.json at the root covers an app without one, and a
 * setting the app only inherits from it is reported at the root alone.
 *
 * @param reportedAtRoot - Settings the root tsconfig.json is reported for
 * @returns The issues and reports of the app, with files relative to the project root
 */
function auditNestedApp(context: TsconfigContext, app: string, isOutside: (file: string) => boolean, reportedAtRoot: ReadonlySet<string>, configFiles: ConfigFiles): AuditSink {
  const { root } = context;
  const dir = join(root, app);
  const sink: AuditSink = { issues: [], reports: [] };
  const own: ConfigFiles = { found: ["package.json"], missing: [] };
  const { pkg, parseError } = readPackageJson(dir);
  validateJsonConfig("package.json", join(dir, "package.json"), parseError, sink);

  const tsconfig = join(dir, "tsconfig.json");
  const rootTsconfig = join(root, "tsconfig.json");
  let compilerOptions: CompilerOptions | undefined;
  if (existsSync(tsconfig)) {
    own.found.push("tsconfig.json");
    if (isOutside(tsconfig)) recordSkippedFile(tsconfig, "outsideProject");
    else compilerOptions = validateJsonConfig("tsconfig.json", tsconfig, undefined, sink);
  } else if (!existsSync(rootTsconfig) && hasTypeScriptSignals(dir, pkg)) {
    own.missing.push("tsconfig.json");
    reportMissingConfig("tsconfig.json", dir, pkg, sink);
  }
  noteOptionalConfigs(dir, sink, own);
  checkTsconfigSettings(compilerOptions, tsconfig, context, sink);
  checkPackageSettings(pkg, sink, dir);

  const isInherited = inheritedFrom(tsconfig, rootTsconfig);
  const isCovered = ({ file, setting }: ConfigIssue): boolean =>
    setting !== undefined && (file === "tsconfig.json" ? reportedAtRoot.has(setting) && isInherited(setting) : pkg?.["private"] === true && PUBLISHING_SETTINGS.has(setting));
  const located = (file: string): string => `${app}/${file}`;
  configFiles.found.push(...own.found.map(located));
  configFiles.missing.push(...own.missing.map(located));
  return {
    issues: sink.issues.filter((issue) => !isCovered(issue)).map((issue) => ({
      ...issue,
      file: located(issue.file),
      ...(issue.setting === "engines.node" ? { suggestion: nestedEnginesSuggestion(root, app) } : {}),
      ...(issue.type === "missing_config" && issue.setting === undefined ? { suggestion: `Create ${located(issue.file)}` } : {}),
    })),
    reports: sink.reports.map((report) => `${app}: ${report}`),
  };
}

/**
 * The settings the root tsconfig.json is certainly reported for, so an app that only inherits one is not reported again.
 * `strict` of a solution file is left out: that file compiles nothing, so the finding belongs to the app.
 */
function rootReportedSettings(written: CompilerOptions | undefined, configPath: string, isOutside: (file: string) => boolean, context: TsconfigContext): ReadonlySet<string> {
  const options = withStrictDefault(written, configPath, context);
  if (options === undefined) return new Set();
  const isSolution = looseReferences(configPath, isOutside) !== undefined;
  const settings = TSCONFIG_RULES.filter((rule) => rule.isViolated(options)).map((rule) => rule.issue.setting);
  return new Set(settings.filter((setting): setting is string => setting !== undefined && !(isSolution && setting === "strict")));
}

/**
 * Checks a project without a root package.json that holds apps in its folders (`backend`, `frontend`). A `.gitignore` or
 * `tsconfig.json` at the root counts for every app; wrong settings are reported in the file that has them.
 */
function auditSplitProject(root: string, apps: readonly string[], sink: AuditSink, configFiles: ConfigFiles): void {
  if (existsSync(join(root, ".gitignore"))) {
    configFiles.found.push(".gitignore");
  } else if (!apps.every((app) => hasInOrAbove(root, app, ".gitignore"))) {
    configFiles.missing.push(".gitignore");
    reportMissingConfig(".gitignore", root, undefined, sink);
  }
  const isOutside = outsideProjectCheck(root);
  const rootTsconfig = join(root, "tsconfig.json");
  const hasRootTsconfig = existsSync(rootTsconfig);
  if (hasRootTsconfig) configFiles.found.push("tsconfig.json");
  const rootOptions = hasRootTsconfig ? validateJsonConfig("tsconfig.json", rootTsconfig, undefined, sink) : undefined;
  noteOptionalConfigs(root, sink, configFiles);

  const context: TsconfigContext = { root, isStrictByDefault: strictByDefault(root, apps) };
  const reportedAtRoot = rootReportedSettings(rootOptions, rootTsconfig, isOutside, context);
  const audits = apps.map((app) => auditNestedApp(context, app, isOutside, reportedAtRoot, configFiles));
  const issues = audits.flatMap((audit) => audit.issues);
  const reportedConfigs = new Set(issues.filter((issue) => issue.setting === "strict").map((issue) => resolve(root, issue.file)));
  checkTsconfigSettings(rootOptions, rootTsconfig, context, sink, (file) => reportedConfigs.has(file));
  sink.issues.push(...issues);
  sink.reports.push(...audits.flatMap((audit) => audit.reports));
}

/**
 * The files behind the tsconfig findings of the root, so a package with the same cause is not reported again. The root
 * findings themselves never change: they are in the baselines of projects that do not use `--workspaces`.
 */
function coveredByRoot(root: string, issues: readonly ConfigIssue[], tsconfigs: WorkspaceTsconfigs, isOutside: (file: string) => boolean): CoveredFiles {
  const rootTsconfig = resolve(root, "tsconfig.json");
  const reportedFor = (setting: string): string[] => issues.filter((issue) => issue.setting === setting).map((issue) => resolve(root, issue.file));
  const withCauses = (setting: TsconfigProblem["setting"], files: readonly string[]): Set<string> =>
    new Set(files.flatMap((file) => [file, tsconfigs.causeOf(file, setting)]));
  const strict = reportedFor("strict");
  return {
    strict: withCauses("strict", strict.includes(rootTsconfig) ? [...strict, ...(looseReferences(rootTsconfig, isOutside) ?? [])] : strict),
    noImplicitAny: withCauses("noImplicitAny", reportedFor("noImplicitAny")),
  };
}

/** One finding for a loose tsconfig setting, with the texts of the root rules. */
function reportTsconfigProblem(root: string, { setting, file, isReferenced, loose }: TsconfigProblem, sink: AuditSink): void {
  const rule = TSCONFIG_RULES.find(({ issue }) => issue.setting === setting);
  if (rule === undefined) return;
  const located = toPosix(relative(root, file));
  sink.issues.push({
    type: "unsafe_setting",
    ...rule.issue,
    file: located,
    ...(isReferenced ? { severity: "medium" as const } : {}),
    ...(loose.length > 0 ? { suggestion: strictReferencesSuggestion(root, loose) } : {}),
  });
  sink.reports.push(`${located}: ${rule.report ?? rule.issue.message}`);
}

/**
 * Checks the nested packages of a project that has a root package.json (`--workspaces`), after the root. Only what belongs
 * to a package is checked in it: a missing `.gitignore`, `engines.node` or `scripts.test` is a matter of the root, and a
 * wrong setting in a shared tsconfig is reported once, at that file.
 *
 * @param packages - Real folders of the packages relative to the root, each once
 * @param sink - Holds the findings of the root and receives those of the packages
 */
function auditNestedPackages(root: string, packages: readonly string[], sink: AuditSink, configFiles: ConfigFiles): void {
  const isOutside = outsideProjectCheck(root);
  const tsconfigs = new WorkspaceTsconfigs(root, packages, isOutside);
  const publishingRules = PACKAGE_RULES.filter(({ issue }) => issue.setting !== undefined && PUBLISHING_SETTINGS.has(issue.setting));
  const configs: string[] = [];
  const withoutTsconfig: string[] = [];

  for (const name of packages) {
    const dir = join(root, name);
    const own: AuditSink = { issues: [], reports: [] };
    const found: ConfigFiles = { found: ["package.json"], missing: [] };
    const { pkg, parseError } = readPackageJson(dir);
    if (parseError !== undefined) reportInvalidJson("package.json", parseError, own);
    if (pkg !== undefined && pkg["private"] !== true) applyRules(publishingRules, pkg, "missing_config", own.issues, own.reports);

    const tsconfig = resolve(dir, "tsconfig.json");
    if (isFileInside(tsconfig, isOutside)) {
      found.found.push("tsconfig.json");
      const error = tsconfigs.errorOf(tsconfig);
      if (error === undefined) configs.push(tsconfig);
      else reportInvalidJson("tsconfig.json", error, own);
    } else if (existsSync(tsconfig) && isOutside(tsconfig)) {
      recordSkippedFile(tsconfig, "outsideProject");
    } else if (!hasInOrAbove(root, name, "tsconfig.json") && hasTypeScriptSignals(dir, pkg)) {
      withoutTsconfig.push(name);
    }
    noteOptionalConfigs(dir, own, found);
    configFiles.found.push(...found.found.map((file) => `${name}/${file}`));
    sink.issues.push(...own.issues.map((issue) => ({ ...issue, file: `${name}/${issue.file}` })));
    sink.reports.push(...own.reports.map((report) => `${name}: ${report}`));
  }

  const isReportedAtRoot = sink.issues.some(({ type, file, severity }) => type === "missing_config" && file === "tsconfig.json" && severity === "high");
  if (withoutTsconfig.length > 0 && !isReportedAtRoot) {
    sink.issues.push({
      type: "missing_config",
      file: "tsconfig.json",
      severity: "high",
      // The names are in the suggestion: the message is part of the baseline fingerprint.
      message: "Nested packages with TypeScript code have no tsconfig.json, and there is none at the root",
      suggestion: `Create a tsconfig.json at the root, or in each package: ${firstNames(withoutTsconfig)}`,
    });
    sink.reports.push(`❌ No tsconfig.json for ${firstNames(withoutTsconfig)}`);
  }
  const problems = tsconfigs.problems(configs, strictByDefault(root), coveredByRoot(root, sink.issues, tsconfigs, isOutside));
  for (const problem of problems) reportTsconfigProblem(root, problem, sink);
}

/**
 * Checks the configuration of the root, or of every nested app when only those have a package.json. Environment files
 * are checked once for the whole project.
 *
 * @param projectRoot - Project root (default: the current directory)
 * @param nestedPackages - Folders relative to the root to check besides a root that has a package.json (`--workspaces`)
 * @returns Issues with files relative to the root
 */
export function performConfigAuditInternal(projectRoot?: string, nestedPackages: readonly string[] = []): ConfigAuditResult {
  const root = projectRoot !== undefined && projectRoot.trim() !== "" ? projectRoot : process.cwd();
  const sink: AuditSink = { issues: [], reports: [] };
  const configFiles: ConfigFiles = { found: [], missing: [] };

  const apps = findApps(root);
  const nestedApps = apps.includes(ROOT_APP) ? [] : apps;
  if (nestedApps.length > 0) auditSplitProject(root, nestedApps, sink, configFiles);
  else auditRoot(root, sink, configFiles);
  for (const app of [ROOT_APP, ...nestedApps]) checkReferencedSettings(join(root, app, "tsconfig.json"), root, sink);
  const packages = apps.includes(ROOT_APP) ? realPackageFolders(root, nestedPackages) : [];
  if (packages.length > 0) auditNestedPackages(root, packages, sink, configFiles);
  checkEnvFiles(root, sink.issues, sink.reports, [...nestedApps, ...packages]);

  const { issues, reports } = sink;
  const isHealthy = !issues.some((i) => i.severity === "critical" || i.severity === "high");
  if (isHealthy && issues.length === 0) {
    reports.push("✅ All critical configurations are properly set");
  }
  return { isHealthy, reports, issues, configFiles };
}
