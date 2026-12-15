/**
 * Which files the security-pattern guard reads. This guard has its own extension list and its own non-production
 * filter; the shared helpers (`isNonProductionPath`, the other guards' extensions) are left as they are.
 */
import { isNonProductionPath } from "../../utils/non-production-path.js";
import { toPosixPath } from "../../utils/muraqib-ignore.js";
import { extensionOf } from "../../utils/rule-extensions.js";

/** Every JavaScript and TypeScript extension, plain `.js` included (AI-written servers are often plain JavaScript). */
export const SECURITY_PATTERN_EXTENSIONS: readonly string[] = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"];

/**
 * Longest file, in characters, that the guard reads. A source file over this size is almost always a vendored
 * library or a bundle (`three.js` is 850 KB); reading it costs far more time than a hand-written file and its
 * findings cannot be acted on.
 */
export const MAX_SCANNED_CHARACTERS = 200_000;

/** Folders of integration tests and of build / maintenance scripts: code that never runs in production. */
const LOCAL_NON_PRODUCTION_DIR = /(^|\/)(?:integration|scripts)\//;

/** Helper files of a test setup that sit outside a test folder (`test-environment.js`, `test-environment-postgis.mjs`). */
const TEST_ENVIRONMENT_FILE = /^test-environment/;

/**
 * Whether a file is skipped by this guard: anything `isNonProductionPath` calls non-production (tests, mocks,
 * benchmarks, fixtures, examples, docs), plus `integration/` and `scripts/` folders and `test-environment*` files.
 *
 * @param file - Project-relative or absolute path (either separator)
 * @returns `true` when the file is not production code
 */
export function isSecurityScanExcluded(file: string): boolean {
  const posix = toPosixPath(file);
  const base = posix.slice(posix.lastIndexOf("/") + 1);
  return isNonProductionPath(posix) || LOCAL_NON_PRODUCTION_DIR.test(posix) || TEST_ENVIRONMENT_FILE.test(base);
}

/** The TypeScript extensions that compile to a JavaScript extension. */
const TYPESCRIPT_SOURCES: Readonly<Record<string, readonly string[]>> = {
  js: ["ts", "tsx", "mts", "cts"],
  jsx: ["tsx"],
  mjs: ["mts"],
  cjs: ["cts"],
};

/**
 * Whether a JavaScript file is the compiled twin of a TypeScript file next to it (`api.js` beside `api.ts`).
 * The twin is the file that is edited; the compiled one would only repeat its findings.
 *
 * @param file - Project-relative path of a scanned file
 * @param knownFiles - Every scanned project-relative path, with `/` separators
 * @returns `true` when `file` has a TypeScript source of the same name in the same folder
 */
export function hasTypeScriptTwin(file: string, knownFiles: ReadonlySet<string>): boolean {
  const posix = toPosixPath(file);
  const sources = TYPESCRIPT_SOURCES[extensionOf(posix)];
  if (sources === undefined) return false;
  const stem = posix.slice(0, posix.lastIndexOf("."));
  return sources.some((extension) => knownFiles.has(`${stem}.${extension}`));
}
