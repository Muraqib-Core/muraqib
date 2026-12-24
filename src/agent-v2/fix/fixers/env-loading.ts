/**
 * Whether anything would put a variable of a `.env` file into `process.env`. Moving a literal to `process.env.NAME`
 * only works when something provides `NAME`, and documenting it in `.env.example` does not.
 */
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { stripBom } from "../../../shared/json-text.js";
import { resolveInside } from "../project-copy.js";

/** A file name of a script that fills or resets a database (`db-reset.js`, `seedDatabase.ts`, `init_db.js`). */
const SEED_FILE = /seed|(?:^|[-_.])db[-_]?(?:reset|init)|(?:reset|init)[-_]?db|^populate/i;
/** A package.json script name that runs such a task (`db:seed`, `db:reset`). */
const SEED_TASK = /seed|db[-_:]?(?:reset|init)|(?:reset|init)[-_:]?db/i;
/** Code in the script itself that reads an env file. */
const LOADS_IN_CODE = /(?:require\(\s*|import\s+|from\s+)["'](?:dotenv|dotenv-flow|dotenv-safe|@dotenvx\/dotenvx)(?:\/[\w-]+)?["']|\bloadEnvFile\s*\(/;
/** Dependencies that load env files, frameworks that read `.env` on their own included. */
const LOADING_PACKAGES = /^(?:dotenv|dotenv-[\w-]+|@dotenvx\/dotenvx|env-cmd|next|vite|nuxt|astro|@nestjs\/config|@remix-run\/dev|@sveltejs\/kit|react-scripts)$/;

function packageOf(root: string): { dependencies: string[]; scripts: [string, string][] } {
  try {
    const pkg = JSON.parse(stripBom(readFileSync(resolveInside(root, "package.json"), "utf-8"))) as Record<string, Record<string, unknown> | undefined>;
    return {
      dependencies: [pkg["dependencies"], pkg["devDependencies"]].flatMap((deps) => Object.keys(deps ?? {})),
      scripts: Object.entries(pkg["scripts"] ?? {}).flatMap(([name, command]): [string, string][] => (typeof command === "string" ? [[name, command]] : [])),
    };
  } catch {
    return { dependencies: [], scripts: [] };
  }
}

/**
 * Why a secret in a seed or reset script is left to a person, or `undefined` when the file is not one, or loads an env
 * file itself. Such scripts run on their own (a package.json script, `docker-compose`), outside the application, so
 * whatever the application loads does not reach them.
 *
 * @param root - Project folder
 * @param file - Project-relative path with `/` separators
 * @param source - Text of the file
 * @returns The reason shown on the plan's `why:` line
 */
export function seedScriptReason(root: string, file: string, source: string): string | undefined {
  const seed = SEED_FILE.test(basename(file, extname(file))) || packageOf(root).scripts.some(([name, command]) => SEED_TASK.test(name) && command.includes(file));
  if (!seed || LOADS_IN_CODE.test(source)) return undefined;
  return `${file} is a seed or reset script that loads no .env file: process.env would be undefined when it runs (for example from a package.json script or docker-compose). Pass the value to that command and change the credential by hand`;
}

/** A warning for a moved secret when the project shows no way of loading `.env`, or `undefined`. */
export function noEnvLoaderWarning(root: string, name: string, source: string): string | undefined {
  const { dependencies, scripts } = packageOf(root);
  if (LOADS_IN_CODE.test(source) || dependencies.some((d) => LOADING_PACKAGES.test(d)) || scripts.some(([, command]) => command.includes("--env-file"))) return undefined;
  return `No .env loader was found in this project: set ${name} in the environment that runs this code, or it is undefined`;
}
