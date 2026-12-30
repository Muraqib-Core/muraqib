/**
 * EnvDocsGuard - compares the environment variables the source reads against `.env.example`.
 *
 * It walks the `.ts` / `.js` source (tests excluded) and reports, by variable name only (values are
 * never read):
 * - `ENV_EXAMPLE_MISSING` (warning): the source reads variables but `.env.example` does not exist;
 *   reported once, listing the names.
 * - `ENV_UNDOCUMENTED` (warning): one issue per variable that `.env.example` does not mention
 *   (`KEY=` or `# KEY=` counts as documented), located at its first read.
 *
 * A monorepo that keeps an `.env.example` in each app is documented by those files too (`apps/web/.env.example`).
 *
 * Variables the platform provides (`CI`, `NODE_ENV`, CI provider detection variables, `TERM`, `HOME`, `PATH`,
 * `XDG_*`, `npm_config_*`, ... see {@link PLATFORM_VARIABLES}) are never reported. Reads in non-production
 * paths (tests, benchmarks, fixtures, examples, docs), on a line containing `muraqib-ignore-env`, in files
 * listed in `.muraqibignore`, and text inside comments or string literals do not count.
 *
 * Not to be confused with `EnvGuard`, which validates the values of an environment (`ENV_INVALID`).
 */
import { existsSync, readFileSync } from "node:fs";
import { SOURCE_EXTENSIONS } from "../utils/rule-extensions.js";
import { join } from "node:path";
import { readDirEntries } from "../shared/fs-safe.js";
import { scanProjectFiles } from "../utils/file-scanner.js";
import { blankJsxText, mayContainJsx } from "../utils/jsx-text.js";
import { isNonProductionPath } from "../utils/non-production-path.js";
import { ENV_MARKER, loadIgnoreMatcher } from "../utils/muraqib-ignore.js";
import { classifyCode, KIND_CODE } from "../utils/source-code-mask.js";
import { BaseGuard } from "./base-guard.js";
import type { AuditContext, AuditIssue, AuditResult } from "./types.js";

/** Name of the template file that documents the variables a project reads. */
const ENV_EXAMPLE = ".env.example";
/**
 * Variables the runtime, the shell or a CI provider sets: documenting them in `.env.example` is noise.
 * Exact names only; `PORT`, `HOST` and credentials such as `GITHUB_TOKEN` or `*_KEY` are not here.
 */
export const PLATFORM_VARIABLES: ReadonlySet<string> = new Set([
  // Runtime and tooling
  "NODE_ENV", "CI",
  // Exported by npm, pnpm and yarn to the scripts they run (the folder where the command was started)
  "INIT_CWD",
  // Set by test runners for every worker (Vitest, Jest)
  "VITEST", "VITEST_WORKER_ID", "VITEST_POOL_ID", "JEST_WORKER_ID",
  // Set by the Next.js runtime (`nodejs` or `edge`); not by the project
  "NEXT_RUNTIME",
  // Set by hosting platforms for every build and invocation (Vercel, Netlify, Cloudflare Pages, AWS Lambda)
  "VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_REGION", "VERCEL_GIT_COMMIT_SHA", "VERCEL_GIT_COMMIT_REF",
  "NETLIFY", "CF_PAGES", "AWS_LAMBDA_FUNCTION_NAME", "AWS_EXECUTION_ENV", "LAMBDA_TASK_ROOT",
  // Terminal and shell
  "TERM", "NO_COLOR", "FORCE_COLOR", "CLICOLOR", "CLICOLOR_FORCE", "COLORTERM", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "PATH", "PWD",
  // Locale, time zone and editor
  "LANG", "LC_ALL", "TZ", "EDITOR", "VISUAL",
  // CI provider detection
  "GITHUB_ACTIONS", "CIRCLECI", "GITLAB_CI", "TRAVIS", "BUILDKITE", "JENKINS_URL", "TF_BUILD", "TEAMCITY_VERSION", "APPVEYOR", "CODEBUILD_BUILD_ID",
  // Set by GitHub Actions for every job
  "GITHUB_OUTPUT", "GITHUB_ENV", "GITHUB_PATH", "GITHUB_STATE", "GITHUB_STEP_SUMMARY", "GITHUB_WORKSPACE", "GITHUB_SHA", "GITHUB_REF", "GITHUB_REF_NAME",
  "GITHUB_RUN_ID", "GITHUB_RUN_NUMBER", "GITHUB_EVENT_NAME", "GITHUB_REPOSITORY", "GITHUB_ACTOR",
  "ACTIONS_ID_TOKEN_REQUEST_URL", "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
]);
/**
 * Variables Windows sets for every process, in lower case. Windows treats environment variable names as case-insensitive
 * and code spells them differently (`SystemRoot`, `SYSTEMROOT`, `comspec`, `windir`), so they are matched case-insensitively.
 */
const WINDOWS_VARIABLES: ReadonlySet<string> = new Set([
  "systemroot", "windir", "comspec", "userprofile", "appdata", "localappdata", "programfiles", "programdata", "pathext", "temp", "tmp",
]);
/** Prefixes of variables the platform sets: XDG base directories and the ones npm exports to scripts. */
const PLATFORM_PREFIXES: readonly string[] = ["XDG_", "npm_config_", "npm_package_", "npm_lifecycle_"];

/**
 * Tells whether a variable is provided by the operating system, the shell, a terminal convention or a CI provider, so it
 * never needs a `.env.example` entry. Windows system variables match in any letter case.
 *
 * @param name - Environment variable name as written in the source
 * @returns `true` for a platform variable
 */
export function isPlatformVariable(name: string): boolean {
  return (
    PLATFORM_VARIABLES.has(name) ||
    WINDOWS_VARIABLES.has(name.toLowerCase()) ||
    PLATFORM_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}
const ENV_USAGE = /(process\.env|import\.meta\.env)(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*["']([A-Za-z_][A-Za-z0-9_]*)["']\s*\])/g;

/**
 * Values Vite itself puts on `import.meta.env` (`MODE`, `BASE_URL`, `PROD`, `DEV`, `SSR`). They are never set in a `.env`
 * file, so documenting them (`PROD=`) would be wrong. They are skipped only when read from `import.meta.env`: a
 * `process.env.MODE` is a variable the project defines itself.
 */
export const VITE_BUILT_INS: ReadonlySet<string> = new Set(["MODE", "BASE_URL", "PROD", "DEV", "SSR"]);

/** `const { A, B: renamed, C = "x", ...rest } = process.env` on one line; group 1 is the text between the braces. */
const ENV_DESTRUCTURE = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*(process\.env|import\.meta\.env)\b/g;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Where an environment variable is first read. */
export interface EnvUsage {
  file: string;
  line: number;
}

/** Another template beside `.env.example`: `.env.appStore.example`, `.env.sample` match, `.env.local` does not. */
const SIBLING_TEMPLATE = /^\.env(?:\.[\w-]+)*\.(?:example|sample|template)$/i;

/**
 * Variable names declared in `.env.example` and in the other templates beside it (a `KEY=` or `# KEY=` line counts as
 * documented); undefined when there is no `.env.example`.
 */
export function readDocumentedKeys(projectRoot: string): Set<string> | undefined {
  if (!existsSync(join(projectRoot, ENV_EXAMPLE))) return undefined;
  const siblings = readDirEntries(projectRoot)
    .filter((entry) => entry.isFile() && entry.name !== ENV_EXAMPLE && SIBLING_TEMPLATE.test(entry.name))
    .map((entry) => entry.name);
  const keys = new Set<string>();
  for (const name of [ENV_EXAMPLE, ...siblings]) {
    for (const raw of readFileSync(join(projectRoot, name), "utf-8").split(/\r?\n/)) {
      const match = /^\s*#?\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(raw);
      if (match?.[1] !== undefined) keys.add(match[1]);
    }
  }
  return keys;
}

/** Folders never searched for an app's own `.env.example`: dependencies, VCS data and build output. */
const EXAMPLE_SEARCH_SKIP: ReadonlySet<string> = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".turbo", ".cache", "vendor"]);
/** How many folders below the project root are searched for an app's own `.env.example`. */
const EXAMPLE_SEARCH_DEPTH = 4;

/** An app's own `.env.example`: the folder it sits in (project-relative, `/`) and the names it documents. */
export interface NestedExample {
  dir: string;
  keys: ReadonlySet<string>;
}

/** The `.env.example` files in sub-folders (`apps/web/.env.example`), each with the folder it covers. */
export function readNestedExamples(projectRoot: string): NestedExample[] {
  const found: NestedExample[] = [];
  const visit = (relative: string, depth: number): void => {
    for (const entry of readDirEntries(join(projectRoot, relative))) {
      if (entry.isDirectory() && depth < EXAMPLE_SEARCH_DEPTH && !EXAMPLE_SEARCH_SKIP.has(entry.name)) visit(relative === "" ? entry.name : `${relative}/${entry.name}`, depth + 1);
      if (entry.isFile() && entry.name === ENV_EXAMPLE && relative !== "") found.push({ dir: relative, keys: readDocumentedKeys(join(projectRoot, relative)) ?? new Set<string>() });
    }
  };
  visit("", 0);
  return found;
}

/** The nested example whose folder holds `file` (the deepest one), if any. */
function coveringExample(examples: readonly NestedExample[], file: string): NestedExample | undefined {
  return examples.filter((example) => file.startsWith(`${example.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
}

/** True for a Vite built-in read from `import.meta.env`. */
function isViteBuiltIn(source: string | undefined, name: string): boolean {
  return source === "import.meta.env" && VITE_BUILT_INS.has(name);
}

/** Variable names read by one destructuring pattern. Renames and defaults keep the env name; `...rest` is skipped. */
function destructuredNames(pattern: string): string[] {
  const names: string[] = [];
  for (const part of pattern.split(",")) {
    const name = part.split(/[:=]/)[0]?.trim() ?? "";
    if (IDENTIFIER.test(name)) names.push(name);
  }
  return names;
}

/** A variable name found on a source line, with the column where its expression starts. */
interface NamedUsage {
  name: string;
  column: number;
}

/** Every environment variable named on one source line, by `process.env.X`, `process.env["X"]` or destructuring. */
function namesOnLine(text: string): NamedUsage[] {
  const direct = [...text.matchAll(ENV_USAGE)].flatMap((match) => {
    const name = match[2] ?? match[3];
    return name === undefined || isViteBuiltIn(match[1], name) ? [] : [{ name, column: match.index }];
  });
  const destructured = [...text.matchAll(ENV_DESTRUCTURE)].flatMap((match) =>
    destructuredNames(match[1] ?? "")
      .filter((name) => !isViteBuiltIn(match[2], name))
      .map((name) => ({ name, column: match.index })),
  );
  return [...direct, ...destructured];
}

/**
 * First usage (file, line) of every environment variable read in source. Lines containing
 * `muraqib-ignore-env` and files listed in `.muraqibignore` do not count as usages, and neither
 * does text inside a comment or a string literal (`process.env.X` in a doc comment or an example).
 */
export function collectUsages(projectRoot: string): Map<string, EnvUsage> {
  const usages = new Map<string, EnvUsage>();
  const files = scanProjectFiles(projectRoot, [...SOURCE_EXTENSIONS], { includeTests: false });
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const isIgnored = loadIgnoreMatcher(projectRoot);
  files.forEach((file) => {
    const relative = file.relativePath.split("\\").join("/");
    if (isIgnored?.(relative) === true || isNonProductionPath(relative)) return;
    // JSX text (`<p>set process.env.X first</p>`) is not code: blank it, keeping length and lines.
    const scanned = mayContainJsx(relative) ? blankJsxText(file.content) : file.content;
    const kinds = classifyCode(scanned);
    const rawLines = file.content.split("\n");
    scanned.split("\n").reduce((offset, scannedLine, index) => {
      const rawLine = rawLines[index] ?? "";
      const text = scannedLine.endsWith("\r") ? scannedLine.slice(0, -1) : scannedLine;
      if (!rawLine.includes(ENV_MARKER)) {
        namesOnLine(text)
          .filter((usage) => kinds[offset + usage.column] === KIND_CODE)
          .forEach(({ name }) => {
            if (!isPlatformVariable(name) && !usages.has(name)) usages.set(name, { file: relative, line: index + 1 });
          });
      }
      return offset + scannedLine.length + 1;
    }, 0);
  });
  return usages;
}

/** Guard that reports environment variables read in source but missing from `.env.example`. */
export class EnvDocsGuard extends BaseGuard {
  private readonly projectRoot: string;

  /**
   * @param projectRoot - Project root to scan
   * @param context - Optional audit context
   */
  constructor(projectRoot: string, context?: AuditContext) {
    super("env-docs-guard", context);
    this.projectRoot = projectRoot;
  }

  async execute(): Promise<AuditResult> {
    const usages = collectUsages(this.projectRoot);
    if (usages.size === 0) return this.ok("No environment variables read in source");
    const rootKeys = readDocumentedKeys(this.projectRoot);
    // A monorepo documents each app's variables in the app's own `.env.example`: a variable read inside such an app is judged
    // against that file, and counts as documented when any template of the project names it.
    const nested = readNestedExamples(this.projectRoot);
    const names = [...usages.keys()].sort();
    const covered = (name: string): boolean => {
      const usage = usages.get(name);
      return usage !== undefined && coveringExample(nested, usage.file) !== undefined;
    };

    if (rootKeys === undefined) {
      const uncovered = names.filter((name) => !covered(name));
      if (uncovered.length > 0) {
        return this.issues(
          [
            this.createIssue(
              "ENV_EXAMPLE_MISSING",
              "warning",
              "Missing .env.example",
              `Source reads ${uncovered.length} environment variable(s) (${uncovered.join(", ")}) but ${ENV_EXAMPLE} does not exist`,
              { file: ENV_EXAMPLE },
              `Create ${ENV_EXAMPLE} listing every variable with a placeholder value`,
              ["env"]
            ),
          ],
          `${ENV_EXAMPLE} is missing`
        );
      }
    }

    const documented = new Set<string>([...(rootKeys ?? []), ...nested.flatMap((example) => [...example.keys])]);
    const issues: AuditIssue[] = [];
    for (const name of names.filter((candidate) => rootKeys !== undefined || covered(candidate))) {
      const usage = usages.get(name);
      if (usage === undefined || documented.has(name)) continue;
      const template = coveringExample(nested, usage.file);
      const templatePath = template === undefined ? ENV_EXAMPLE : `${template.dir}/${ENV_EXAMPLE}`;
      issues.push(
        this.createIssue(
          "ENV_UNDOCUMENTED",
          "warning",
          "Undocumented environment variable",
          `${name} is read in ${usage.file}:${usage.line} but missing from ${templatePath}`,
          { file: usage.file, line: usage.line },
          `Add ${name}= with a placeholder to ${templatePath}`,
          ["env"]
        )
      );
    }
    return issues.length === 0 ? this.ok("Every environment variable read in source is documented") : this.issues(issues, `${issues.length} undocumented environment variable(s)`);
  }
}
