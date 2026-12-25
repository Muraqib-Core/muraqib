import fs from "fs";
import path from "path";
import { globSync } from "glob";
import { SOURCE_SCAN_IGNORED_DIRS, STATIC_ASSET_DIR } from "../shared/constants.js";
import { generatedSourceKind, MAX_SOURCE_FILE_BYTES } from "./generated-file.js";
import { recordSkippedFile, type SkipReason } from "./skipped-files.js";
import { outsideProjectCheck } from "../shared/fs-safe.js";
import { isTestPath } from "./non-production-path.js";

/**
 * FileScanner: shared helper for reading and searching project files,
 * so the audits do not each re-implement file discovery with glob.
 */
export interface ScannedFile { // muraqib-ignore-dead: auto-suppressed by script for ScannedFile
  path: string;
  relativePath: string;
  content: string;
}

export interface ScanOptions {
  /** Also read spec files and the `tests/` folder (used to find where an export is consumed). */
  includeTests?: boolean;
}

/** Ignored at any depth, so nested `node_modules` of a monorepo workspace are skipped too. */
const ALWAYS_IGNORED = [
  ...SOURCE_SCAN_IGNORED_DIRS.map((dir) => `**/${dir}/**`),
  `${STATIC_ASSET_DIR}/**`,
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
  "**/*.min.{js,mjs,cjs}",
];
/**
 * Whether a project-relative POSIX path is inside a `public/` folder of static assets: the folder at the project
 * root, or a `public/` that sits next to a `package.json` (a workspace package). A `public/` folder anywhere else
 * (`src/pages/public/`, a Next.js route) is source and stays.
 *
 * @param root - Project root
 * @param relativePath - Path of the file relative to `root`, with `/` separators
 * @param hasPackageJson - Whether a project-relative directory holds a `package.json` (cached by the caller)
 * @returns `true` when the file belongs to a static-assets folder
 */
function inStaticAssetDir(relativePath: string, hasPackageJson: (dir: string) => boolean): boolean {
  const segments = relativePath.split("/").slice(0, -1);
  return segments.some((segment, index) => segment === STATIC_ASSET_DIR && (index === 0 || hasPackageJson(segments.slice(0, index).join("/"))));
}

/**
 * Same at every depth: `tests/` at the root and `packages/x/tests/` are both test folders. This only saves
 * the walk; the exact rule is {@link isTestPath} (`tests/`, `test/`, `__tests__/`, `*.test.*`, `*.spec.*`).
 */
const TEST_IGNORED = ["**/tests/**", "**/test/**", "**/__tests__/**"];

/** Whether the bytes start with a UTF-16 byte-order mark, which UTF-8 decoding would turn into garbage. */
function hasUtf16Mark(bytes: Buffer): boolean {
  const [first, second] = bytes;
  return (first === UTF16_BOM_HIGH && second === UTF16_BOM_LOW) || (first === UTF16_BOM_LOW && second === UTF16_BOM_HIGH);
}

/** Bytes at the start of a file searched for a NUL, which text never contains. */
const BINARY_PROBE_BYTES = 8192;
const UTF16_BOM_HIGH = 0xff;
const UTF16_BOM_LOW = 0xfe;

/**
 * Reads one source file as UTF-8 text.
 *
 * @param file - Absolute path
 * @returns The text, or the reason it must be skipped: over the size limit, unreadable, or not UTF-8 text
 */
function readSourceText(file: string): { text: string } | { skipped: SkipReason } {
  try {
    const stats = fs.statSync(file);
    // Reading a named pipe or a device would wait forever.
    if (!stats.isFile()) return { skipped: "unreadable" };
    if (stats.size > MAX_SOURCE_FILE_BYTES) return { skipped: "tooLarge" };
    const bytes = fs.readFileSync(file);
    if (hasUtf16Mark(bytes) || bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { skipped: "undecodable" };
    return { text: bytes.toString("utf-8") };
  } catch {
    return { skipped: "unreadable" };
  }
}

/** The folder a link leads to; the path itself when it cannot be resolved. */
export function realFolder(folder: string): string {
  try {
    return fs.realpathSync(folder);
  } catch {
    return folder;
  }
}

/** A source file the scanner would read, found by name only. */
export interface ListedFile {
  /** Absolute path. */
  path: string;
  /** Project-relative path with `/` separators. */
  relativePath: string;
}

/**
 * Lists the project's source files matching the given extensions, by name only (no file is opened): the same
 * glob, the same ignored folders (`node_modules`, build output, `.d.ts`, `.min.js`), the same `public/` static-asset
 * rule and the same test-file rule as {@link scanProjectFiles}. Generated and unreadable files can only be told apart
 * by reading them, so they are still listed here.
 *
 * @param targetPath - Project root
 * @param fileExtensions - Extensions without the dot, e.g. `["ts", "js"]`
 * @param options - Scan options (`includeTests`)
 * @returns The files in glob order
 */
export function listProjectFiles(targetPath: string, fileExtensions: readonly string[], options: ScanOptions = {}): ListedFile[] {
  const pattern = fileExtensions.length === 1 ? `**/*.${fileExtensions[0]}` : `**/*.{${fileExtensions.join(",")}}`;
  // glob does not walk a `cwd` that is itself a link, so walk the real folder and report paths under `targetPath`.
  const files = globSync(pattern, {
    cwd: realFolder(targetPath),
    ignore: options.includeTests ? ALWAYS_IGNORED : [...ALWAYS_IGNORED, ...TEST_IGNORED],
  });
  const packageDirs = new Map<string, boolean>();
  const hasPackageJson = (dir: string): boolean => {
    let found = packageDirs.get(dir);
    if (found === undefined) {
      found = fs.existsSync(path.join(targetPath, dir, "package.json"));
      packageDirs.set(dir, found);
    }
    return found;
  };
  const listed: ListedFile[] = [];
  for (const found of files) {
    const file = path.resolve(targetPath, found);
    const relativePath = found.split(path.sep).join("/");
    if (inStaticAssetDir(relativePath, hasPackageJson)) continue;
    if (options.includeTests !== true && isTestPath(relativePath)) continue;
    listed.push({ path: file, relativePath });
  }
  return listed;
}

/**
 * Reads the project's source files matching the given extensions.
 * Files that cannot be read (broken symlink, permissions, deleted mid-scan) are skipped
 * instead of aborting the whole audit. A `public/` folder of static assets (at the root or beside a `package.json`) is
 * skipped, a `src/pages/public/` route folder is not. Generated, minified and vendored files (a `.min.js` name, a generated
 * banner, a `sourceMappingURL` comment, a line over 2000 characters, a size over 1 MB) are skipped too, and
 * unless `includeTests` is set so are test files of every extension (`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`).
 *
 * Files the scan could not analyse for a reason the reader cares about (over the size limit, a line over 2000
 * characters, unreadable, not UTF-8 text) are noted in the running audit's skipped-files ledger, which the
 * audit report prints; a file that is skipped on purpose (a generated banner, a `sourceMappingURL`) is not.
 *
 * A symlink to a file outside the project is not read; it is noted in the ledger too. A link that stays inside the
 * project is scanned.
 *
 * @param targetPath - Project root
 * @param fileExtensions - Extensions without the dot, e.g. `["ts", "js"]`
 * @param options - Scan options
 * @returns The readable files with their content
 */
export function scanProjectFiles(
  targetPath: string,
  fileExtensions: string[] = ["ts", "js"],
  options: ScanOptions = {}
): ScannedFile[] {
  const scannedFiles: ScannedFile[] = [];
  const isOutside = outsideProjectCheck(targetPath);

  for (const { path: file, relativePath } of listProjectFiles(targetPath, fileExtensions, options)) {
    if (isOutside(file)) {
      recordSkippedFile(file, "outsideProject");
      continue;
    }
    const read = readSourceText(file);
    if ("skipped" in read) {
      recordSkippedFile(file, read.skipped);
      continue;
    }
    const content = read.text;
    const generated = generatedSourceKind(content);
    if (generated !== undefined) {
      if (generated === "longLine") recordSkippedFile(file, "longLine");
      continue;
    }
    scannedFiles.push({ path: file, relativePath, content });
  }

  return scannedFiles;
}
