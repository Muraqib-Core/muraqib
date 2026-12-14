import { toPosixPath } from "./muraqib-ignore.js";

/** Folders that hold tests, mocks, benchmarks, fixtures, examples or documentation rather than shipped code. */
const NON_PRODUCTION_DIR = /(^|\/)(?:tests?|__tests__|__mocks__|bench|benchmarks?|fixtures?|examples?|docs?)\//;
/** Test files by name: `a.test.ts`, `a.spec.js`, `a.test.tsx`, ... */
const NON_PRODUCTION_FILE = /\.(?:test|spec)\.[^/]+$/;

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
  return NON_PRODUCTION_DIR.test(posix) || NON_PRODUCTION_FILE.test(posix);
}
