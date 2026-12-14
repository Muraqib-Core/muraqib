import fs from "fs";
import path from "path";
import { globSync } from "glob";
import { SOURCE_SCAN_IGNORED_DIRS, STATIC_ASSET_DIR } from "../shared/constants.js";
import { isGeneratedSource, MAX_SOURCE_FILE_BYTES } from "./generated-file.js";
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

/**
 * Reads the project's source files matching the given extensions.
 * Files that cannot be read (broken symlink, permissions, deleted mid-scan) are skipped
 * instead of aborting the whole audit. A `public/` folder of static assets (at the root or beside a `package.json`) is
 * skipped, a `src/pages/public/` route folder is not. Generated, minified and vendored files (a `.min.js` name, a generated
 * banner, a `sourceMappingURL` comment, a line over 2000 characters, a size over 1 MB) are skipped too, and
 * unless `includeTests` is set so are test files of every extension (`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`).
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
  const pattern = fileExtensions.length === 1 ? `**/*.${fileExtensions[0]}` : `**/*.{${fileExtensions.join(",")}}`;

  const files = globSync(pattern, {
    cwd: targetPath,
    absolute: true,
    ignore: options.includeTests ? ALWAYS_IGNORED : [...ALWAYS_IGNORED, ...TEST_IGNORED],
  });

  const scannedFiles: ScannedFile[] = [];
  const packageDirs = new Map<string, boolean>();
  const hasPackageJson = (dir: string): boolean => {
    let found = packageDirs.get(dir);
    if (found === undefined) {
      found = fs.existsSync(path.join(targetPath, dir, "package.json"));
      packageDirs.set(dir, found);
    }
    return found;
  };

  for (const file of files) {
    const relativePath = path.relative(targetPath, file).split(path.sep).join("/");
    if (inStaticAssetDir(relativePath, hasPackageJson)) continue;
    if (options.includeTests !== true && isTestPath(relativePath)) continue;
    let content: string;
    try {
      if (fs.statSync(file).size > MAX_SOURCE_FILE_BYTES) continue;
      content = fs.readFileSync(file, "utf-8");
    } catch {
      continue;
    }
    if (isGeneratedSource(content)) continue;
    scannedFiles.push({ path: file, relativePath, content });
  }

  return scannedFiles;
}
