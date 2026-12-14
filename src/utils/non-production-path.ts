import { toPosixPath } from "./muraqib-ignore.js";

/** Folders that hold tests, mocks, benchmarks, fixtures, examples or documentation rather than shipped code. */
const NON_PRODUCTION_DIR = /(^|\/)(?:tests?|__tests__|__mocks__|bench|benchmarks?|fixtures?|examples?|docs?)\//;

/** Folders that hold tests only. */
const TEST_DIR = /(^|\/)(?:tests?|__tests__)\//;

/** Test files by name: `a.test.ts`, `a.spec.js`, `a.test.tsx`, ... (a `test` or `spec` part between two dots). Linear, no regex backtracking. */
function isTestFileName(posix: string): boolean {
  const parts = posix.slice(posix.lastIndexOf("/") + 1).split(".");
  return parts.some((part, index) => index > 0 && index < parts.length - 1 && (part === "test" || part === "spec"));
}

/**
 * Tells whether a path is test, benchmark, fixture, example or documentation material instead of
 * production code. Backslashes are accepted, so Windows and POSIX paths give the same answer.
 *
 * @param file - Project-relative (or absolute) file path
 * @returns `true` for `*.test.*`, `*.spec.*` and files under `test/`, `tests/`, `__tests__/`, `__mocks__/`,
 *   `bench/`, `benchmark(s)/`, `fixture(s)/`, `example(s)/`, `doc(s)/`
 */
export function isNonProductionPath(file: string): boolean {
  const posix = toPosixPath(file);
  return NON_PRODUCTION_DIR.test(posix) || isTestFileName(posix);
}

/**
 * Tells whether a path is a test: a file under `test/`, `tests/` or `__tests__/` at any depth, or a
 * `*.test.*` / `*.spec.*` file. Narrower than {@link isNonProductionPath}, which also covers examples,
 * benchmarks, fixtures and documentation.
 *
 * @param file - Project-relative (or absolute) file path
 * @returns `true` for a test file
 */
export function isTestPath(file: string): boolean {
  const posix = toPosixPath(file);
  return TEST_DIR.test(posix) || isTestFileName(posix);
}
