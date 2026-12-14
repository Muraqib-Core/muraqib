import fs from "fs";
import path from "path";
import { globSync } from "glob";
import { SOURCE_SCAN_IGNORED_DIRS } from "../shared/constants.js";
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
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
  "**/*.min.{js,mjs,cjs}",
];
/**
 * Same at every depth: `tests/` at the root and `packages/x/tests/` are both test folders. This only saves
 * the walk; the exact rule is {@link isTestPath} (`tests/`, `test/`, `__tests__/`, `*.test.*`, `*.spec.*`).
 */
const TEST_IGNORED = ["**/tests/**", "**/test/**", "**/__tests__/**"];

/**
 * Reads the project's source files matching the given extensions.
 * Files that cannot be read (broken symlink, permissions, deleted mid-scan) are skipped
 * instead of aborting the whole audit. Generated, minified and vendored files (a `.min.js` name, a generated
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

  for (const file of files) {
    const relativePath = path.relative(targetPath, file).split(path.sep).join("/");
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
