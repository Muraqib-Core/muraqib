import { toPosixPath } from "./muraqib-ignore.js";

/**
 * Folders that hold tests, end-to-end tests (`e2e/`), seed data (`seed/`, `seeds/`, `seeders/`), mocks, benchmarks,
 * fixtures, examples (`example/`, `sample/`, `samples/`) or documentation rather than shipped code, and a top-level
 * `integration/` folder (integration tests, as in NestJS and Angular; `src/integration/` is not matched).
 * Accepts "sample/05-sql/app.module.ts" and "integration/typeorm/a.ts"; rejects "src/integration/stripe.ts".
 */
const NON_PRODUCTION_DIR = /(^|\/)(?:tests?|__tests__|__mocks__|e2e|seeds?|seeders?|bench|benchmarks?|fixtures?|examples?|samples?|docs?)\/|^integration\//;

/** Folders that hold tests only. */
const TEST_DIR = /(^|\/)(?:tests?|__tests__|e2e)\//;

/** Folders that hold test data: `fixtures/`, `__fixtures__/`, `__mocks__/`. */
const FIXTURE_DIR = /(^|\/)(?:fixtures?|__fixtures__|__mocks__)\//;

/** Test files by name: `a.test.ts`, `a.spec.js`, `a.e2e-spec.ts`, ... (a test-like part between two dots). Linear, no regex backtracking. */
function isTestFileName(posix: string): boolean {
  const parts = posix.slice(posix.lastIndexOf("/") + 1).split(".");
  return parts.some((part, index) => index > 0 && index < parts.length - 1 && (part === "test" || part === "spec" || part === "e2e" || part === "e2e-spec"));
}

/** Seed scripts by name: `seed.ts`, `seeds.js`, `db.seed.ts` (a file whose name, or its part before the extension, is `seed`/`seeds`). */
function isSeedFileName(posix: string): boolean {
  const parts = posix.slice(posix.lastIndexOf("/") + 1).split(".");
  return parts.length > 1 && parts.some((part, index) => index < parts.length - 1 && (part === "seed" || part === "seeds"));
}

/**
 * Tells whether a path is test, benchmark, fixture, example or documentation material instead of
 * production code. Backslashes are accepted, so Windows and POSIX paths give the same answer.
 *
 * @param file - Project-relative (or absolute) file path
 * @returns `true` for `*.test.*`, `*.spec.*`, `*.e2e-spec.*`, `seed.*` and files under `test/`, `tests/`, `__tests__/`,
 *   `__mocks__/`, `e2e/`, `seed/`, `seeds/`, `seeders/`, `bench/`, `benchmark(s)/`, `fixture(s)/`, `example(s)/`, `sample(s)/`, `doc(s)/`, and a top-level `integration/`
 */
export function isNonProductionPath(file: string): boolean {
  const posix = toPosixPath(file);
  return NON_PRODUCTION_DIR.test(posix) || isTestFileName(posix) || isSeedFileName(posix);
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

/**
 * Tells whether a path is a test ({@link isTestPath}) or test data (`fixture(s)/`, `__fixtures__/`, `__mocks__/`).
 * Examples, samples, seeds, benchmarks and documentation are not included.
 *
 * @param file - Project-relative (or absolute) file path
 * @returns `true` for a test or fixture file
 */
export function isTestOrFixturePath(file: string): boolean {
  return isTestPath(file) || FIXTURE_DIR.test(toPosixPath(file));
}
