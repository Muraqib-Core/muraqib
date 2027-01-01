/**
 * Environment-file audit: tracked or unignored `.env` files holding secret-looking values.
 */
import { lstatSync, readFileSync, realpathSync } from "fs";
import { join, relative } from "path";
import { outsideProjectCheck, readDirEntries } from "../shared/fs-safe.js";
import { recordSkippedFile } from "../utils/skipped-files.js";
import { trackedEnvFiles, gitIgnoredFiles, isGitIgnored } from "./helpers/git-protection.js";
import { isExposedEnvValue, matchesSecretPattern } from "./secret-detector.js";
import { isSampleSecretValue } from "./secret-values.js";
import { isNonProductionPath } from "../utils/non-production-path.js";
import { getSensitiveMuraqibEnvKeys } from "./env-options.js";
import { ENV_FILE_PATTERN, ENV_TEMPLATE_PATTERN, parseEnvEntries } from "./helpers/env-parser.js";
import type { EnvEntry } from "./helpers/env-parser.js";
import type { ConfigIssue } from "./config-types.js";

/** Parses an env file into entries; returns `[]` when it cannot be read. */
function readEnvEntries(filePath: string): EnvEntry[] {
  try {
    return parseEnvEntries(readFileSync(filePath, "utf-8"));
  } catch {
    return [];
  }
}

/**
 * Names of entries whose values look like real secrets (values are never reported). In an example, fixture, test or
 * documentation folder a sample word (`supersecret`, `password`) is a placeholder, not a secret.
 */
function exposedKeys(file: string, entries: readonly EnvEntry[], sensitiveKeys: ReadonlySet<string>): string[] {
  const example = isNonProductionPath(file);
  return entries
    .filter((e) => isExposedEnvValue(e.key, e.value, sensitiveKeys) && !(example && isSampleSecretValue(e.value)))
    .map((e) => e.key);
}

/**
 * Whether the file is a tracked `.env` of an example, fixture, test or documentation folder (`examples/app/.env`): its
 * values are illustrations nobody rotates, so the finding is reported but does not block. A value in a real credential
 * format (`ghp_...`, `AKIA...`) keeps the full severity wherever the file lives.
 */
function isIllustrationFile(file: string, entries: readonly EnvEntry[], secrets: readonly string[]): boolean {
  if (!isNonProductionPath(file)) return false;
  return !entries.some((entry) => secrets.includes(entry.key) && matchesSecretPattern(entry.value.trim()));
}

/** A value that points at a secret instead of holding it: `op://vault/item`, `$NAME`, `${NAME}`. */
const REFERENCE_VALUE = /^(?:(?:op|vault):\/\/\S+|\$\{?\w+\}?)?$/;

/** Lists non-template env files directly inside `root` and the app folders, relative to `root`. Links are not listed. */
function localEnvFiles(root: string, apps: readonly string[]): string[] {
  return ["", ...apps.map((app) => `${app}/`)].flatMap((folder) =>
    readDirEntries(join(root, folder))
      .filter((d) => d.isFile() && ENV_FILE_PATTERN.test(d.name) && !ENV_TEMPLATE_PATTERN.test(d.name))
      .map((d) => `${folder}${d.name}`)
  );
}

/**
 * Whether the tracked path is a symbolic link to an ignored file (`packages/db/.env -> ../../.env`): version control
 * holds the link only, so the values it leads to are not committed.
 */
function linksToIgnoredFile(root: string, file: string): boolean {
  try {
    if (!lstatSync(join(root, file)).isSymbolicLink()) return false;
    return isGitIgnored(root, relative(realpathSync(root), realpathSync(join(root, file))).replaceAll("\\", "/"));
  } catch {
    return false;
  }
}

/**
 * Audits environment files (templates excluded):
 * - tracked by version control with secret-looking values -> critical `exposed_secret`;
 * - tracked without secret-looking values -> high `tracked_env_file`;
 * - present, not tracked, not ignored and holding secret-looking values -> high `exposed_secret`.
 * Ignored, untracked files are the normal local setup and are never reported. Secret values are
 * never copied into messages; only variable names are. Tracked files are found anywhere in the repository; untracked
 * ones in the root and in the given app folders.
 *
 * @param root - Project root
 * @param issues - Receives the findings
 * @param reports - Receives the report lines
 * @param apps - App folders of a split project, or nested packages (`--workspaces`), relative to the root
 */
export function checkEnvFiles(root: string, issues: ConfigIssue[], reports: string[], apps: readonly string[] = []): void {
  const sensitiveKeys = new Set(getSensitiveMuraqibEnvKeys());
  const tracked = trackedEnvFiles(root, ENV_FILE_PATTERN, ENV_TEMPLATE_PATTERN);

  const isOutside = outsideProjectCheck(root);
  for (const file of tracked) {
    if (linksToIgnoredFile(root, file)) continue;
    if (isOutside(join(root, file))) {
      recordSkippedFile(join(root, file), "outsideProject");
      continue;
    }
    const entries = readEnvEntries(join(root, file));
    // An unreadable or empty env file exposes nothing, so it is not worth a finding.
    if (entries.length === 0) continue;
    const secrets = exposedKeys(file, entries, sensitiveKeys);
    const illustration = isIllustrationFile(file, entries, secrets);
    if (secrets.length > 0) {
      issues.push({
        type: "exposed_secret",
        file,
        severity: illustration ? "medium" : "critical",
        message: `Environment file ${file} is tracked by version control and contains secret-looking values for: ${secrets.join(", ")}`,
        suggestion: `Rotate these secrets, untrack the file ("git rm --cached ${file}"), add it to .gitignore and purge it from history`,
      });
      reports.push(`🔴 Secrets committed in ${file}`);
    } else {
      const referencesOnly = entries.every((entry) => REFERENCE_VALUE.test(entry.value.trim()));
      issues.push({
        type: "tracked_env_file",
        file,
        severity: referencesOnly ? "low" : illustration ? "medium" : "high",
        message: `Environment file ${file} is tracked by version control and defines ${entries.length} variable(s)`,
        suggestion: `Untrack it ("git rm --cached ${file}"), add it to .gitignore and commit a .env.example template instead`,
      });
      reports.push(`${referencesOnly ? "ℹ️" : "🔴"} Tracked environment file: ${file}`);
    }
  }

  const isTracked = new Set(tracked);
  const untracked = localEnvFiles(root, apps).filter((file) => !isTracked.has(file));
  const ignored = gitIgnoredFiles(root, untracked);
  for (const file of untracked) {
    if (ignored.has(file)) continue;
    const secrets = exposedKeys(file, readEnvEntries(join(root, file)), sensitiveKeys);
    if (secrets.length === 0) continue;
    issues.push({
      type: "exposed_secret",
      file,
      severity: "high",
      message: `Environment file ${file} is not git-ignored and contains secret-looking values for: ${secrets.join(", ")}`,
      suggestion: `Add ${file} to .gitignore before committing and keep real secrets out of version control`,
    });
    reports.push(`⚠️ Unignored environment file with secrets: ${file}`);
  }
}
