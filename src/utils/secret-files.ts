/**
 * Which files the secret scan reads. Deliberately separate from the source discovery of the code-quality guards: a
 * credential leaks from `config/prod.json`, `public/config.js`, a generated file or a minified line just as well as
 * from `src/`.
 */
import { lstatSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { globSync } from "glob";
import { ENV_FILE_PATTERN, ENV_TEMPLATE_PATTERN } from "../core/helpers/env-parser.js";
import { runGit } from "../core/helpers/git-protection.js";
import { SKIPPED_DIR_NAMES } from "../shared/constants.js";

/** Largest file searched for secrets, in bytes. A larger one is reported as not scanned. */
export const MAX_SECRET_FILE_BYTES = 5 * 1024 * 1024;

/** Dependencies, version control and build output. */
const EXCLUDED_DIRS: ReadonlySet<string> = new Set([...SKIPPED_DIR_NAMES, "storybook-static"]);
/** Lockfiles hold hashes and registry addresses, not authored content. */
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|[^/]+\.lock)$/;
/** Formats that are not text (and source maps, which are build output). */
const BINARY_FILE =
  /\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|ico|icns|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|node|wasm|bin|o|a|pyc|woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|mov|avi|flac|psd|sqlite|db|parquet|map|tsbuildinfo)$/i;
/** Files that are text whatever bytes they hold: a stray NUL byte must not turn one into an unchecked "binary". */
const TEXT_FILE = /\.(?:[cm]?[jt]sx?|json[5c]?|ya?ml|toml|ini|cfg|conf|properties|env|xml|html?|svg|css|scss|md|mdx|txt|sh|py|rb|go|rs|java|kt|php|cs|sql|tf|pem|key)$/i;

/** A file the secret scan reads. */
export interface SecretFile {
  /** Absolute path. */
  path: string;
  /** Project-relative path with `/` separators. */
  relativePath: string;
}

/** The result of reading one file: its text, or why it was not searched. `binary` marks content holding NUL bytes. */
export type SecretFileContent = { text: string; binary: boolean } | { skipped: "tooLarge" | "unreadable" } | { missing: true };

function isCandidate(relativePath: string): boolean {
  const segments = relativePath.split("/");
  const base = segments[segments.length - 1] ?? "";
  if (segments.slice(0, -1).some((segment) => EXCLUDED_DIRS.has(segment))) return false;
  // Real env files belong to ConfigGuard; committed templates are not read by it, so they are scanned here.
  if (ENV_FILE_PATTERN.test(base) && !ENV_TEMPLATE_PATTERN.test(base)) return false;
  return !LOCKFILE.test(relativePath) && !BINARY_FILE.test(base);
}

function walk(root: string, dir: string, dot: boolean): string[] {
  const ignore = [...EXCLUDED_DIRS].map((name) => `**/${name}/**`);
  return globSync("**/*", { cwd: path.join(root, dir), nodir: true, dot, posix: true, ignore }).map((file) => (dir === "" ? file : `${dir}/${file}`));
}

const isDirectory = (file: string): boolean => {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
};

/**
 * The tracked files plus the untracked ones git does not ignore, or `undefined` outside a git work tree (or when git
 * lists nothing, as in a folder the surrounding repository ignores). `core.fsmonitor` is switched off because the
 * audited repository's own configuration could otherwise make git run a command of its choosing.
 */
function gitFiles(root: string): string[] | undefined {
  const { status, stdout } = runGit(["-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], root);
  if (status !== 0 || stdout === "") return undefined;
  return [...new Set(stdout.split("\0").filter((file) => file !== ""))].flatMap((file) => {
    // A submodule is listed as one folder, an untracked nested repository as `folder/`: walk them.
    const dir = file.endsWith("/") ? file.slice(0, -1) : file;
    return isDirectory(path.join(root, dir)) ? walk(root, dir, false) : [file];
  });
}

/**
 * Lists the files to search for secrets, by name only, sorted by path.
 *
 * @param root - Project root
 * @returns Git-tracked and untracked-not-ignored files (every file when there is no git), without dependencies, build
 *   output, lockfiles, binaries and real `.env` files
 */
export function listSecretFiles(root: string): SecretFile[] {
  return (gitFiles(root) ?? walk(root, "", true))
    .filter(isCandidate)
    .sort((a, b) => a.localeCompare(b))
    .map((relativePath) => ({ path: path.join(root, relativePath), relativePath }));
}

/** Decodes UTF-16 by its byte-order mark, everything else as UTF-8. */
function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return bytes.toString("utf-8");
}

/**
 * Reads a file for the secret scan. NUL bytes are removed, so UTF-16 text without a byte-order mark is still searched.
 *
 * @param file - A listed file
 * @returns The text, the reason it could not be searched, or `missing` for a tracked file deleted from the work tree
 */
export function readSecretFile(file: SecretFile): SecretFileContent {
  try {
    lstatSync(file.path);
  } catch {
    return { missing: true };
  }
  try {
    const stats = statSync(file.path);
    if (!stats.isFile()) return { skipped: "unreadable" };
    if (stats.size > MAX_SECRET_FILE_BYTES) return { skipped: "tooLarge" };
    const text = decode(readFileSync(file.path));
    const hasNul = text.includes("\0");
    return { text: hasNul ? text.replaceAll("\0", "") : text, binary: hasNul && !TEXT_FILE.test(file.relativePath) };
  } catch {
    return { skipped: "unreadable" };
  }
}
