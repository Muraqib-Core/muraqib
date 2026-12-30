/**
 * Types and helpers shared by the Docker scanner modules.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ScanIssueInput } from "../../core/findings/finding.js";
import { programPath } from "../../../utils/package-manager-command.js";

const execFileAsync = promisify(execFile);
const TIMEOUT = 10_000;
const MAX_OUTPUT = 2 * 1024 * 1024;

export type ComposeDocument = { services?: Record<string, Record<string, unknown>> };

/**
 * Narrows a parsed YAML value to a compose document.
 * An empty file, a comments-only file or a lone `---` parses to null; scalars and sequences are not
 * compose documents either. All of these carry no services, so they yield an empty document.
 */
export function toComposeDocument(value: unknown): ComposeDocument {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const services = (value as { services?: unknown }).services;
  if (typeof services !== "object" || services === null || Array.isArray(services)) return {};
  return { services: services as Record<string, Record<string, unknown>> };
}

export type DockerCommand = (args: string[], cwd: string) => Promise<string>;

export function safeName(name: string): string {
  return name.replace(/[^\w./-]/g, "_").slice(0, 180);
}

/** An image reference made safe for a message: like {@link safeName}, keeping the `:tag` and `@digest` separators. */
export function safeImageName(image: string): string {
  return image.replace(/[^\w./:@-]/g, "_").slice(0, 180);
}

/**
 * A variable name that promises a credential: `API_KEY`, `API_KEYS`, `API_KEY2`, `AUTHKEY`, `DB_PASSWORD`, `AWS_CREDENTIALS`.
 * Rejects `KEYBOARD`, `TOKENIZERS_PARALLELISM`, `CREDIT_LIMIT` and `PASSWORDLESS_LOGIN`.
 */
const SECRET_NAME = /passw(?!ordless)|passphrase|secret|token(?!iz)|cred(?!its?(?:_|$))|(?:^|_|api|access|private|auth|encryption|signing|master|ssh)keys?\d*(?:$|_)/i;
/**
 * Names about a secret that do not hold one: a file or folder to read it from, a limit on it (`MAX_TOKENS`), or a public
 * key (`JWT_PUBLIC_KEY`, `NODE_GPG_KEYS`; not `PUBLIC_KEY_PASSWORD`).
 */
const NOT_THE_SECRET = /_(?:file|path|dir|directory|ttl|timeout|expiry|expires|expires_in|expiration|length|name)$|(?:^|_)max_(?:\w+_)?tokens$|public_?keys?(?!.*(?:passw|passphrase|secret|token))|(?:^|_)gpg_?keys?$/i;

/** Names are judged by their first characters, so a name as long as the file cannot stall the patterns above. */
const MAX_NAME = 200;

/**
 * Whether an `ARG` or `ENV` instruction declares a variable that holds a credential. Only the names are judged, never
 * the values: `ENV PASSWORD_FILE=/run/secrets/pw` and `ENV NODE_OPTIONS=--token-limit=1` declare no secret.
 *
 * @param instruction - One Dockerfile instruction with its continuations joined
 * @returns `true` when a declared name is a credential name
 */
export function declaresSecretVariable(instruction: string): boolean {
  const declaration = /^(?:ARG|ENV)\s+(.*)$/i.exec(instruction)?.[1];
  if (declaration === undefined) return false;
  // Quoted and `\ ` escaped values are dropped first, so a space or `=` inside one does not start a new name.
  const bare = declaration.replace(/"(?:[^"\\]|\\.)*"|'[^']*'|\\./g, "_");
  const words = bare.trim().split(/\s+/);
  // `ENV NAME value` (the old form) declares one name; `ARG a b` and `ENV a=1 b=2` declare one per word.
  const declared = /^ENV\s/i.test(instruction) && !(words[0] ?? "").includes("=") ? words.slice(0, 1) : words;
  return declared.map((word) => (word.split("=")[0] ?? "").slice(0, MAX_NAME)).some((name) => SECRET_NAME.test(name) && !NOT_THE_SECRET.test(name));
}

export async function defaultDocker(args: string[], cwd: string): Promise<string> {
  const result = await execFileAsync(programPath("docker"), args, { cwd, timeout: TIMEOUT, maxBuffer: MAX_OUTPUT });
  return result.stdout;
}

export function instructions(content: string): Array<{ text: string; line: number }> {
  const result: Array<{ text: string; line: number }> = [];
  let current = "";
  let start = 1;
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const trimmed = raw.trim();
    if (!current) start = index + 1;
    if (!trimmed || trimmed.startsWith("#")) continue;
    const continuation = trimmed.endsWith("\\");
    current += (current ? " " : "") + (continuation ? trimmed.slice(0, -1).trim() : trimmed);
    if (!continuation) {
      result.push({ text: current, line: start });
      current = "";
    }
  }
  if (current) result.push({ text: current, line: start });
  return result;
}

export interface ScanState {
  findings: ScanIssueInput[];
  diagnostics: string[];
  scannedInputs: string[];
  skippedInputs: string[];
  partial: boolean;
}
