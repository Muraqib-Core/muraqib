/*
### 🔍 Dependency & Architecture Auditor (`dependency-audit.ts`)

An advanced auditing utility designed to analyze project source code dependencies, detect structural issues, and ensure code health by scanning TypeScript/JavaScript files.

#### Key Features:
* **Deprecated API Detection:** Scans codebase for obsolete or deprecated APIs (e.g., `url.parse`, `fs.exists`, `__dirname` in ESM) and suggests modern alternatives.
* **Circular Dependency Detection:** Builds a file relationship graph and runs a Depth-First Search (DFS) algorithm to locate cyclic module imports.
* **Version & Lockfile Inspection:** Scans lock files (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`) for duplicate package versions.
*/
import { blankJsxText, mayContainJsx } from "../utils/jsx-text.js";
import fs from "fs";
import { SOURCE_EXTENSIONS } from "../utils/rule-extensions.js";
import path from "path";
import { scanProjectFiles } from "../utils/file-scanner.js";
import { maskLiteralsAndComments } from "../utils/code-mask.js";
import { SKIPPED_DIR_NAMES } from "../shared/constants.js";
import { outsideProjectCheck } from "../shared/fs-safe.js";
import { toPosix } from "../shared/paths.js";
import { findApps, ROOT_APP } from "../utils/find-apps.js";
import { isCommonJsFile, isEsModuleFile } from "../utils/module-kind.js";
import { isCommonJsTypeScriptFile } from "./helpers/ts-module-kind.js";
import type { TsModuleCache } from "./helpers/ts-module-kind.js";
import { BaseGuard } from "./base-guard.js";
import { createAliasExpander } from "./helpers/path-aliases.js";
import { extractImportSpecifiers, findCycles, resolveImportTarget } from "./helpers/import-graph.js";
import { dropTypeOnlyCycles } from "./helpers/type-only-cycles.js";
import {
  collectNpmLockVersions,
  collectPnpmLockVersions,
  collectYarnLockVersions,
  findDuplicateVersions,
} from "./helpers/lockfile-duplicates.js";
import type { PackageVersions } from "./helpers/lockfile-duplicates.js";
import type { AuditResult, AuditIssue, AuditContext } from "./types.js";

/** Stable machine-readable codes for dependency findings. */
type DependencyFindingCode = "DEPENDENCY_CIRCULAR" | "DEPENDENCY_DEPRECATED_API" | "DEPENDENCY_DUPLICATE_PACKAGE";

/** One structured dependency finding (mirrors an entry of `reports`). */
interface DependencyFinding {
  code: DependencyFindingCode;
  severity: "error" | "warning" | "info";
  message: string;
  file?: string;
}

export interface DependencyAuditResult { // muraqib-ignore-dead: auto-suppressed by script for DependencyAuditResult
  isClean: boolean;
  reports: string[];
  circularDependencies: string[][];
  /** Cycles left out because TypeScript erases one of their imports (they exist only in types). */
  typeOnlyCyclesIgnored: number;
  /** `true` when cycles were found but Muraqib's `typescript` could not be loaded, so none could be ignored. */
  typeOnlyFilterSkipped: boolean;
  /** @deprecated Never set: Muraqib always uses its own `typescript`, not the audited project's. */
  typeOnlyFilterUnsupportedVersion?: string;
  /** @deprecated Never set: Muraqib always uses its own `typescript`, not the audited project's. */
  typeOnlyFilterCompat?: { packageName: string; version?: string };
  outdatedPackages: string[];
  duplicatePackages: string[];
  deprecatedImports: string[];
  /** Structured findings with stable codes; one per entry of `reports`. */
  findings: DependencyFinding[];
}

interface DependencyAuditOptions {
  targetPath: string;
}

interface DeprecatedPattern {
  id: string;
  pattern: RegExp;
  suggestion: string;
  /** Module specifiers whose import is itself deprecated (checked on the unmasked specifier list). */
  modules?: readonly string[];
  /** `info` for an API that Node documents as legacy but not deprecated (default `warning`). */
  severity?: "warning" | "info";
}

const DEPRECATED_PATTERNS: DeprecatedPattern[] = [
  { id: "url.parse", pattern: /(?<![.\w$])url\.parse\b/, suggestion: "Use new URL() constructor instead" },
  {
    id: "querystring",
    pattern: /(?<![.\w$])querystring\.(?:parse|stringify|escape|unescape)\b/,
    suggestion: "Use URLSearchParams instead",
    modules: ["querystring", "node:querystring"],
    // Node documents `querystring` as Legacy ("still maintained, new code should use URLSearchParams"), not as deprecated.
    severity: "info",
  },
  { id: "createDecipher", pattern: /\bcrypto\.createDecipher\b/, suggestion: "Use crypto.createDecipheriv instead" },
  { id: "new-buffer", pattern: /\bnew\s+Buffer\s*\(/, suggestion: "Use Buffer.from() or Buffer.alloc() explicitly" },
  {
    id: "buffer-call",
    pattern: /(?<!\bnew\s+)(?<![.\w$])\bBuffer\s*\(/,
    suggestion: "Avoid calling Buffer() as a function; use Buffer.from/alloc",
  },
  { id: "fs.exists", pattern: /\bfs\.exists\s*\(/, suggestion: "Use fs.existsSync or fs.promises.access instead" },
  { id: "process.binding", pattern: /\bprocess\.binding\b/, suggestion: "Deprecated internal API" },
  { id: "dirname", pattern: /__dirname\b/, suggestion: "Use import.meta.url with fileURLToPath instead (ESM)" },
  { id: "require", pattern: /(?<![.\w$])require\s*\(/, suggestion: "Use dynamic import() instead (ESM)" },
];

/** Directory names whose contents are build output or vendored code. */
const GENERATED_SEGMENTS: ReadonlySet<string> = new Set([...SKIPPED_DIR_NAMES, "generated"]);

/** Directories where CommonJS `require()` is acceptable. */
const REQUIRE_ALLOWED_SEGMENTS: ReadonlySet<string> = new Set(["scripts", "config", "tests"]);

const LOCK_FILES: ReadonlyArray<{ name: string; collect: (content: string, into: PackageVersions) => void }> = [
  { name: "package-lock.json", collect: collectNpmLockVersions },
  { name: "yarn.lock", collect: collectYarnLockVersions },
  { name: "pnpm-lock.yaml", collect: collectPnpmLockVersions },
];

const DECLARATION_FILE = /\.d\.[cm]?ts$/;

/** True when a path lies in a build-output directory or is a declaration file (whole segments only). */
function isGeneratedPath(posixPath: string): boolean {
  const segments = posixPath.split("/");
  const fileName = segments.pop() ?? "";
  return DECLARATION_FILE.test(fileName) || segments.some((segment) => GENERATED_SEGMENTS.has(segment));
}

function isRequireAllowed(posixPath: string): boolean {
  if (/^src\/index\.[cm]?[jt]s$/.test(posixPath)) return true;
  return posixPath.split("/").slice(0, -1).some((segment) => REQUIRE_ALLOWED_SEGMENTS.has(segment));
}

/** Per-audit caches of "is this folder's package ESM" and "what `module` does this folder's tsconfig set". */
interface ModuleKindCaches {
  packageType: Map<string, boolean>;
  tsModule: TsModuleCache;
}

/** Whether `require()` is fine in a file: a scripts, config or tests folder, `src/index`, a CommonJS file, or a TypeScript file compiled to CommonJS. */
function isRequireExpected(file: { path: string; posix: string }, root: string, caches: ModuleKindCaches): boolean {
  return isRequireAllowed(file.posix) || isCommonJsFile(file.path, root, caches.packageType) || isCommonJsTypeScriptFile(file.path, root, caches.packageType, caches.tsModule);
}

/** A top-level `const`, `let` or `var` that declares `__dirname` itself, as ES modules do from `import.meta.url`. */
const LOCAL_DIRNAME_DECLARATION = /\b(?:const|let|var)\s+__dirname\b/;

/** `require` declared by the file itself, as ES modules do with `createRequire(import.meta.url)`. */
const LOCAL_REQUIRE_DECLARATION = /\b(?:const|let|var)\s+require\b/;

/**
 * Whether `__dirname` is a real problem in a file: it only is where the global does not exist (an ES module) and the file
 * does not declare its own `__dirname`. In CommonJS it is valid, and a local declaration is the recommended replacement.
 *
 * @param file - The scanned file
 * @param maskedContent - File content with comments and string literals blanked out
 * @param root - Project root
 * @param typeCache - Shared "package declares an ES module" cache
 * @returns `true` when a `__dirname` use should be reported
 */
function isDirnameMisuse(
  file: { path: string },
  maskedContent: string,
  root: string,
  typeCache: Map<string, boolean>
): boolean {
  return isEsModuleFile(file.path, root, typeCache) && !LOCAL_DIRNAME_DECLARATION.test(maskedContent);
}

/**
 * `fs` bound to Node's file system module: `import fs from "fs"`, `import * as fs from "node:fs"`, `require("fs")`.
 * Accepts `from "node:fs"` and `require('fs')`; rejects `from "@effect/platform"` and `from "fs-extra"`.
 */
const NODE_FS_IMPORT = /(?:\bfrom\s*|\brequire\s*\(\s*)["'](?:node:)?fs["']/;

/**
 * Whether a match of a deprecated-API pattern is how the file's module system is meant to be used, so it is not reported:
 * `require()` in CommonJS, scripts,
 * `.tsx`/`.jsx` and files that declare it themselves, `__dirname` in CommonJS or where the file declares it itself.
 */
function isExpectedUsage(
  id: string,
  file: { path: string; posix: string; content: string },
  maskedContent: string,
  root: string,
  caches: ModuleKindCaches
): boolean {
  // `fs.exists(` is deprecated only on Node's `fs`; `fs` can also be Effect's FileSystem service or another library.
  if (id === "fs.exists") return !NODE_FS_IMPORT.test(file.content);
  // In `.tsx` and `.jsx` a bundler resolves `require()` (`require("./logo.png")`).
  if (id === "require") return /\.[jt]sx$/.test(file.posix) || LOCAL_REQUIRE_DECLARATION.test(maskedContent) || isRequireExpected(file, root, caches);
  if (id === "dirname") return !isDirnameMisuse(file, maskedContent, root, caches.packageType);
  return false;
}

function readTextFile(filePath: string): string | undefined {
  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch {
    return undefined;
  }
}

/** A package locked at more than one version, and the lock file to report it at (relative to the project root). */
interface LockedDuplicate {
  name: string;
  versions: string[];
  file: string;
}

/**
 * Packages locked at more than one version by the lock files of one folder.
 *
 * @param projectRoot - Project root
 * @param app - Folder relative to the root, or {@link ROOT_APP}
 * @param isIgnored - Lock files that must not be read
 * @returns The duplicates, or undefined when the folder has no lock file
 */
function duplicatesOfApp(projectRoot: string, app: string, isIgnored: (file: string) => boolean): LockedDuplicate[] | undefined {
  const versions: PackageVersions = new Map();
  let firstLockFile: string | undefined;
  for (const lock of LOCK_FILES) {
    const file = path.join(projectRoot, app, lock.name);
    const content = isIgnored(file) ? undefined : readTextFile(file);
    if (content === undefined) continue;
    firstLockFile ??= app === ROOT_APP ? lock.name : `${app}/${lock.name}`;
    lock.collect(content, versions);
  }
  if (firstLockFile === undefined) return undefined;
  const file = firstLockFile;
  return findDuplicateVersions(versions).map((duplicate) => ({ ...duplicate, file }));
}

/**
 * Duplicates in the root lock file, or in the lock file of every nested app (`backend`, `apps/web`) when the root has
 * no package.json. Versions are compared within one app, never across apps. The root lock file covers the apps that
 * have none of their own. A nested lock file that links outside the project is not read.
 */
function findLockedDuplicates(projectRoot: string): LockedDuplicate[] {
  const readRoot = (): LockedDuplicate[] => duplicatesOfApp(projectRoot, ROOT_APP, () => false) ?? [];
  const apps = findApps(projectRoot);
  if (apps.includes(ROOT_APP)) return readRoot();
  const isOutside = outsideProjectCheck(projectRoot);
  const perApp = apps.map((app) => duplicatesOfApp(projectRoot, app, isOutside));
  return [...(perApp.includes(undefined) ? readRoot() : []), ...perApp.flatMap((duplicates) => duplicates ?? [])];
}

function performDependencyAuditInternal(targetPath: string): DependencyAuditResult {
  const reports: string[] = [];
  const findings: DependencyFinding[] = [];
  const outdatedPackages: string[] = [];
  const duplicatePackages: string[] = [];
  const deprecatedImports: string[] = [];

  const scannedFiles = scanProjectFiles(targetPath, [...SOURCE_EXTENSIONS]);

  // Graph keys are the scanner's relativePath (normalised to "/"), so edges and nodes connect.
  const analysed = scannedFiles
    .map((file) => ({ ...file, posix: toPosix(file.relativePath) }))
    .filter(
      (file) =>
        !isGeneratedPath(file.posix) &&
        // Avoid scanning this auditor so its own pattern definitions are not self-matched.
        file.posix !== "src/core/dependency-guard.ts"
    );

  const relativeByAbsolute = new Map<string, string>();
  for (const file of analysed) {
    relativeByAbsolute.set(path.normalize(file.path), file.posix);
  }

  const graph: Map<string, Set<string>> = new Map();
  const moduleKindCaches: ModuleKindCaches = { packageType: new Map<string, boolean>(), tsModule: new Map<string, string | undefined>() };

  const expandAlias = createAliasExpander(targetPath);
  const resolveFile = (fromFile: string, specifier: string): string | undefined => {
    for (const candidate of [specifier, ...expandAlias(fromFile, specifier)]) {
      const resolved = resolveImportTarget(fromFile, candidate, (file) => relativeByAbsolute.has(path.normalize(file)));
      if (resolved !== undefined) return relativeByAbsolute.get(path.normalize(resolved));
    }
    return undefined;
  };

  for (const file of analysed) {
    const edges = new Set<string>();
    graph.set(file.posix, edges);

    const specifiers = extractImportSpecifiers(file.content, { includeTypeOnly: false });
    for (const specifier of specifiers) {
      const target = resolveFile(file.path, specifier);
      if (target !== undefined) edges.add(target);
    }

    // JSX text (`<p>call require() first</p>`) is not code.
    const maskedContent = maskLiteralsAndComments(mayContainJsx(file.posix) ? blankJsxText(file.content) : file.content);
    for (const dp of DEPRECATED_PATTERNS) {
      const matchesCode = dp.pattern.test(maskedContent);
      const matchesModule = dp.modules?.some((moduleName) => specifiers.includes(moduleName)) ?? false;
      if (!matchesCode && !matchesModule) continue;
      if (isExpectedUsage(dp.id, file, maskedContent, targetPath, moduleKindCaches)) continue;

      const message = `Deprecated API usage in ${file.posix}: ${dp.pattern} -> ${dp.suggestion}`;
      deprecatedImports.push(message);
      reports.push(message);
      findings.push({ code: "DEPENDENCY_DEPRECATED_API", severity: dp.severity ?? "warning", message, file: file.posix });
    }
  }

  const fileByNode = new Map(analysed.map((file) => [file.posix, { path: file.path, content: file.content }]));
  const typeOnly = dropTypeOnlyCycles({
    cycles: findCycles(graph),
    projectRoot: targetPath,
    fileOf: (node) => fileByNode.get(node),
    resolveTarget: (from, specifier) => resolveFile(from.path, specifier),
  });
  const circularDependencies = typeOnly.cycles;
  for (const cycle of circularDependencies) {
    const message = `Circular dependency detected: ${cycle.join(" \u2192 ")}`;
    reports.push(message);
    const first = cycle[0];
    findings.push({
      code: "DEPENDENCY_CIRCULAR",
      severity: "warning",
      message,
      ...(first === undefined ? {} : { file: first }),
    });
  }

  // Check lock files for duplicate package versions. A 0.x version is not "outdated" per se,
  // and without network access we cannot know about newer majors, so no version heuristic runs here.
  for (const duplicate of findLockedDuplicates(targetPath)) {
    const count = duplicate.versions.length;
    duplicatePackages.push(`${duplicate.name} (${count} versions in lock file: ${duplicate.versions.join(", ")})`);
    const message = `Duplicate package versions: ${duplicate.name} appears ${count} times (${duplicate.versions.join(", ")})`;
    reports.push(message);
    findings.push({ code: "DEPENDENCY_DUPLICATE_PACKAGE", severity: "info", message, file: duplicate.file });
  }

  return {
    isClean: reports.length === 0,
    reports,
    circularDependencies,
    typeOnlyCyclesIgnored: typeOnly.dropped,
    typeOnlyFilterSkipped: typeOnly.skipped,
    outdatedPackages,
    duplicatePackages,
    deprecatedImports,
    findings,
  };
}

const FINDING_TITLES: Readonly<Record<DependencyFindingCode, string>> = {
  DEPENDENCY_CIRCULAR: "Circular dependency",
  DEPENDENCY_DEPRECATED_API: "Deprecated API usage",
  DEPENDENCY_DUPLICATE_PACKAGE: "Duplicate package versions",
};

const FINDING_RECOMMENDATIONS: Readonly<Record<DependencyFindingCode, string>> = {
  DEPENDENCY_CIRCULAR: "Extract the shared code into a separate module to break the import cycle",
  DEPENDENCY_DEPRECATED_API: "Replace the deprecated API with the suggested modern alternative",
  DEPENDENCY_DUPLICATE_PACKAGE: "Dedupe the lock file (for example `npm dedupe`) or align version ranges",
};

/** One short line for the module message: how many type-only cycles were ignored, or that the check was skipped. */
function typeOnlyNote(result: DependencyAuditResult): string {
  if (result.typeOnlyFilterSkipped) {
    return "; type-only import filtering skipped (Muraqib's own typescript could not be loaded; reinstall Muraqib), so cycles that exist only in types may be reported";
  }
  return result.typeOnlyCyclesIgnored > 0
    ? `; ${result.typeOnlyCyclesIgnored} import cycle(s) that exist only in types were ignored`
    : "";
}

/**
 * Analyses dependencies for circular imports, duplicate and outdated packages, and deprecated APIs.
 * Severity levels used: info (duplicate packages), warning.
 *
 * Lock files are read per app when the root has no package.json; the source files are always scanned once, from the root.
 */
export class DependencyGuard extends BaseGuard {
  private options: DependencyAuditOptions;

  constructor(options: DependencyAuditOptions, context?: AuditContext) {
    super("dependency-guard", context);
    this.options = options;
  }

  /**
   * Run the dependency audit and map each structured finding to an issue with a stable code.
   *
   * @returns Audit result
   */
  async execute(): Promise<AuditResult> {
    const result = performDependencyAuditInternal(this.options.targetPath);

    const issues: AuditIssue[] = result.findings.map((finding) =>
      this.createIssue(
        finding.code,
        finding.severity,
        FINDING_TITLES[finding.code],
        finding.message,
        finding.file === undefined ? undefined : { file: finding.file },
        FINDING_RECOMMENDATIONS[finding.code]
      )
    );

    const note = typeOnlyNote(result);
    if (issues.length === 0) {
      return this.ok(`No dependency issues detected${note}`);
    }

    return this.issues(issues, `Found ${issues.length} dependency issue(s)${note}`);
  }
}

/**
 * Run the dependency audit on a project directory.
 *
 * @param targetPath - Project root
 * @returns Audit result
 * @deprecated Use DependencyGuard class instead
 */
export function performDependencyAudit(targetPath: string): DependencyAuditResult {
  return performDependencyAuditInternal(targetPath);
}
