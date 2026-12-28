import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { findSecrets, type SecretType } from "../../../core/secret-detector.js";
import { TOKEN_FORMATS, type TokenFormat } from "../../../core/secret-formats.js";
import { isNonProductionPath } from "../../../utils/non-production-path.js";
import { commentOnlyLines } from "../../../utils/source-code-mask.js";
import { collectUsages, readDocumentedKeys } from "../../../core/env-docs-guard.js";
import type { AgentIssue } from "../../../agent/types.js";
import type { PlanStep } from "../../types.js";
import { linkRefusal, resolveInside } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult, ProposedFix } from "../types.js";
import { clientSideReason } from "./client-side.js";
import { buildEnvExample } from "./env-example.js";
import { noEnvLoaderWarning, seedScriptReason } from "./env-loading.js";
import { notAnExpressionReason, ownerOfLiteral } from "./literal-position.js";
import { NO_DIFF_PROGRAMS, NO_FSMONITOR } from "../../../utils/git-safety.js";
import { programPath } from "../../../utils/package-manager-command.js";

const SCAN = { includeHeuristics: false, ignorePlaceholders: true } as const;
const GIT_MAX_BUFFER = 512 * 1024 * 1024;
const MIN_IDENTIFIER_LENGTH = 2;
const MIN_KEY_LENGTH = 4;
// A quoted string literal on one line: 'a', "b" or `c` (escapes allowed).
const LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
// Identifier directly before the literal: `const a = `, `a: string = `, `a: `, `"a": `.
const IDENT_BEFORE = /([A-Za-z_$][\w$]*)['"]?\s*(?::\s*[\w$.<>[\]| ]+?\s*=|[:=])\s*$/;

const WARN_ROTATE = "Rotate this credential: it was written in source code";
const WARN_HISTORY = "This secret exists in git history: rewriting history is not enough, you MUST rotate it";
const WARN_NO_GIT = "Could not check git history; assume the secret is exposed and rotate it";

interface Literal {
  start: number;
  end: number;
  /** Text between the quotes, exactly as written in source. */
  inner: string;
}

/** A literal followed by `:` is a property key (`"apiKey": "..."`), never the value to replace. */
const OBJECT_KEY_AFTER = /^\s*:/;

/** Finds the quoted literals of one line; template literals with `${}` and object keys are not candidates. */
function literalsOf(line: string): Literal[] {
  return [...line.matchAll(LITERAL)]
    .filter((m) => !(m[0].startsWith("`") && m[0].includes("${")) && !OBJECT_KEY_AFTER.test(line.slice(m.index + m[0].length)))
    .map((m) => ({ start: m.index, end: m.index + m[0].length, inner: m[0].slice(1, -1) }));
}

/** The one literal on the line that is the secret, or undefined when none or several qualify. */
function pickSecretLiteral(line: string): { literal: Literal; type: SecretType } | undefined {
  const matches = findSecrets(line, SCAN);
  const qualifying = literalsOf(line).filter((l) => findSecrets(`${line.slice(0, l.start)}"xxxx"${line.slice(l.end)}`, SCAN).length < matches.length);
  const only = qualifying.length === 1 ? qualifying[0] : undefined;
  const type = matches[0]?.type;
  return only === undefined || type === undefined ? undefined : { literal: only, type };
}

/** Names of types and classes a schema or a typed config writes as a value (`password: 'String'`); never a credential. */
const TYPE_NAMES: ReadonlySet<string> = new Set(["string", "number", "boolean", "object", "array", "date", "int", "float", "bigint", "symbol", "any", "unknown", "null", "undefined", "id", "text", "json", "buffer"]);

/** A value made only of letters and the separators `-`, `_`, `.` and space. */
const WORDS_ONLY = /^[A-Za-z]+(?:[-_. ][A-Za-z]+)*$/;

/** A lower-case letter followed by an upper-case one inside a word (`UsedFor`, `fooBar`): the shape of a chosen password, not of a plain word. */
const MIXED_CASE = /[a-z][A-Z]/;

const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Why a literal assigned to a password-like key is an ordinary word and not a credential, or undefined when it may be one.
 * Applies only to the weak `password` type (`password: "..."`, `secret = "..."`): a known token format
 * (Stripe, GitHub, AWS, Google, Slack, a JWT, a PEM key) and every other type are never screened. Ordinary means:
 * - a type or class name (`String`, `Number`, `Boolean`);
 * - letters and separators only, with no digit and no inner capital (`forgot-password`, `reset-password`);
 * - a value equal to or containing its own key name (`password: "password"`, `RESET_PASSWORD: "reset-password"`).
 *
 * @param type - What the secret detector called the match
 * @param inner - The literal between its quotes
 * @param key - The identifier the literal is assigned to, if any
 * @returns The reason to leave the issue manual, or undefined
 */
export function ordinaryValueReason(type: SecretType, inner: string, key: string | undefined): string | undefined {
  if (type !== "password" || knownTokenFormat(inner) !== undefined) return undefined;
  const why = (what: string): string => `the value "${inner}" looks like ${what}, not a credential: the audit may be a false positive, check it by hand`;
  if (TYPE_NAMES.has(inner.toLowerCase())) return why("a type name");
  const own = key === undefined ? "" : lettersOf(key);
  if (own.length >= MIN_KEY_LENGTH && lettersOf(inner).includes(own)) return why("its own key name");
  if (WORDS_ONLY.test(inner) && !MIXED_CASE.test(inner)) return why("an ordinary word");
  return undefined;
}

/**
 * Why the plan calls a secret finding a likely false positive, or `undefined`: the literal on the reported line is an
 * ordinary word assigned to a password-like key (see {@link ordinaryValueReason}). This is the ONLY case the optional
 * `muraqib-ignore-secret` offer covers; every other reason a secret stays manual (client-side code, a Bearer header, a
 * several-literal line) says nothing about the value, so it is never offered for suppression.
 *
 * @param issue - A `secret-guard` issue with a line
 * @param source - Text of the file the issue is in
 * @returns The reason, or `undefined` when the finding is not a likely false positive
 */
export function falsePositiveReason(issue: AgentIssue, source: string): string | undefined {
  if (issue.line === undefined) return undefined;
  const line = source.split("\n")[issue.line - 1];
  const picked = line === undefined ? undefined : pickSecretLiteral(line);
  return picked === undefined || line === undefined ? undefined : ordinaryValueReason(picked.type, picked.literal.inner, IDENT_BEFORE.exec(line.slice(0, picked.literal.start))?.[1]);
}

/** A stored password hash (bcrypt, argon2, scrypt, PBKDF2 or a crypt scheme): code compares with it, it does not log in with it. */
const PASSWORD_HASH = /^\$(?:2[abxy]|argon2(?:id|i|d)?|scrypt|pbkdf2[\w-]*|[156y])\$/;

/** An operand that only asks whether a value is there; comparing with it does not depend on the value. */
const ABSENT = "(?!\\s*(?:undefined|null|''|\"\")(?![\\w$]))";

/** Whether `source` compares the value named `name` with something: `===`, `!==`, `case name:` or `timingSafeEqual`. */
function isCompared(source: string, name: string): boolean {
  const id = `(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`;
  return [`${id}\\s*[!=]==?(?!=)${ABSENT}`, `(?<!(?:undefined|null|''|"")\\s*)[!=]==?\\s*${id}`, `\\bcase\\s+${id}\\s*:`, `\\btimingSafeEqual\\([^;\\n]*${id}`].some((pattern) =>
    new RegExp(pattern).test(source)
  );
}

/**
 * Why reading the value from the environment would change what the code does without any error, or undefined.
 * An unset variable is `undefined`: a comparison with it is then always false, or true when the other side is
 * missing too, so a password hash or a compared value is left for a person.
 *
 * @param source - Text of the file
 * @param line - The reported line
 * @param literal - The secret literal on that line
 * @returns The reason to leave the issue manual, or undefined
 */
function silentChangeReason(source: string, line: string, literal: Literal): string | undefined {
  if (PASSWORD_HASH.test(literal.inner)) return "the value is a password hash that the code compares with: without the variable that check silently stops working, so change it by hand";
  const before = line.slice(0, literal.start);
  const name = IDENT_BEFORE.exec(before)?.[1];
  const inline = /[!=]==?\s*$/.test(before) || /^\s*[!=]==?/.test(line.slice(literal.end));
  if (!inline && (name === undefined || !isCompared(source, name))) return undefined;
  return "the code compares this value: with the variable unset the comparison changes without any error (it can even accept a missing credential), so move it by hand and fail at startup when it is missing";
}

/** `stripeKey` -> `STRIPE_KEY`, `API-key` -> `API_KEY`. */
export function toUpperSnake(identifier: string): string {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
}

function baseName(before: string, type: SecretType): string {
  const identifier = IDENT_BEFORE.exec(before)?.[1];
  const derived = identifier === undefined ? "" : toUpperSnake(identifier);
  if (derived.length >= MIN_IDENTIFIER_LENGTH && /^[A-Z_]/.test(derived)) return derived;
  return toUpperSnake(type);
}

/** Names that say what a value is but not whose. */
const UNOWNED_NAMES: ReadonlySet<string> = new Set(["PASSWORD", "PASSWD", "PWD", "PASS", "SECRET", "TOKEN"]);

/** `PASSWORD` -> `ADMIN_PASSWORD` when the code says whose it is. */
function ownedName(base: string, owner: () => string | undefined): string {
  if (!UNOWNED_NAMES.has(base)) return base;
  const prefix = toUpperSnake(owner() ?? "");
  return /^[A-Z]/.test(prefix) && !prefix.endsWith(base) ? `${prefix}_${base}` : base;
}

/** The variable name: from the token format for a Bearer literal, else from the identifier the literal is assigned to (and its owner). */
function envNameFor(before: string, type: SecretType, decision: Extract<SchemeDecision, { kind: "bearer" }> | undefined, owner: () => string | undefined): string {
  return decision === undefined ? ownedName(baseName(before, type), owner) : bearerEnvName(before, decision.format);
}

function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  const next = (n: number): string => (taken.has(`${base}_${n}`) ? next(n + 1) : `${base}_${n}`);
  return next(2);
}

type HistoryState = "found" | "clean" | "unknown";

/** Looks for `value` in the file's git history in memory; the value never reaches a command line. */
function checkHistory(projectRoot: string, file: string, value: string): HistoryState {
  try {
    const log = execFileSync(programPath("git"), [...NO_FSMONITOR, "log", "--all", "-p", "--no-show-signature", ...NO_DIFF_PROGRAMS, "--", file], {
      cwd: projectRoot,
      encoding: "utf-8",
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return log.includes(value) ? "found" : "clean";
  } catch {
    return "unknown";
  }
}

function warningsFor(history: HistoryState, last = "process.env.NAME is string | undefined; adjust types if the code expects string"): string[] {
  const warnings = [WARN_ROTATE];
  if (history === "found") warnings.push(WARN_HISTORY);
  if (history === "unknown") warnings.push(WARN_NO_GIT);
  return [...warnings, last];
}

/** An auth scheme word followed by one token: `"Bearer <token>"`. The scheme is part of the literal and must survive the fix. */
const SCHEME_LITERAL = /^(Bearer|Basic|Token|Digest|ApiKey|Api-Key)[ \t]+(\S+)$/i;

/** Environment variable names for the token formats that say what they are; other formats use the enclosing key. */
const FORMAT_ENV_NAMES: ReadonlyMap<string, string> = new Map([
  ["Stripe secret key", "STRIPE_SECRET_KEY"],
  ["GitHub personal access token", "GITHUB_TOKEN"],
  ["GitHub fine-grained token", "GITHUB_TOKEN"],
  ["Slack token", "SLACK_TOKEN"],
  ["Google API key", "GOOGLE_API_KEY"],
]);

/** Keys that only name the header, not the credential: they say nothing about which token it is. */
const GENERIC_KEYS: ReadonlySet<string> = new Set(["AUTHORIZATION", "AUTH", "HEADER", "HEADERS", "BEARER", "TOKEN"]);

const FALLBACK_BEARER_NAME = "AUTHORIZATION_TOKEN";

/** The known credential format a whole token has (a Stripe, GitHub, Slack, Google or JWT format), or undefined. */
function knownTokenFormat(token: string): TokenFormat | undefined {
  return TOKEN_FORMATS.find((f) => (f.type === "api_key" || f.type === "oauth_token") && f.valueForm !== "none" && new RegExp(`^(?:${f.source})$`).test(token) && (f.verify?.(token) ?? true));
}

/** Name for the variable that will hold a Bearer token: the token format, else the enclosing key, else `AUTHORIZATION_TOKEN`. */
function bearerEnvName(before: string, format: TokenFormat): string {
  const fromFormat = FORMAT_ENV_NAMES.get(format.description);
  if (fromFormat !== undefined) return fromFormat;
  const identifier = IDENT_BEFORE.exec(before)?.[1];
  const derived = identifier === undefined ? "" : toUpperSnake(identifier);
  return derived.length >= MIN_IDENTIFIER_LENGTH && /^[A-Z_]/.test(derived) && !GENERIC_KEYS.has(derived) ? derived : FALLBACK_BEARER_NAME;
}

function bearerWarning(name: string): string {
  return `Set ${name} to the token only, without "Bearer ": the code adds the prefix. If ${name} is not set the header becomes "Bearer undefined"`;
}

/** What the fixer does with a literal that starts with an auth scheme: a template that keeps `Bearer `, or a reason to leave it. */
type SchemeDecision = { kind: "bearer"; format: TokenFormat; scheme: string } | { kind: "skip"; reason: string };

function decideScheme(inner: string, scheme: string, token: string): SchemeDecision {
  const format = scheme.toLowerCase() === "bearer" ? knownTokenFormat(token) : undefined;
  if (format === undefined) return { kind: "skip", reason: `the literal starts with "${scheme} ": replacing all of it would drop that prefix, so rebuild the header by hand` };
  if (/[`\\]|\$\{/.test(inner)) return { kind: "skip", reason: "the Bearer literal contains a backtick, a backslash or ${ and cannot become a template literal safely" };
  return { kind: "bearer", format, scheme };
}

/** `SECRET_*` codes of the secret guard that are not a literal in source, so moving a literal cannot fix them. */
const NOT_SOURCE_SECRET_CODES: ReadonlySet<string> = new Set(["SECRET_ENV_VALUE", "SECRET_SCAN_INCOMPLETE"]);

/**
 * These codes are only a part of a larger expression, so replacing the quoted literal with `process.env.NAME`
 * would break the code while the audit looks clean (the verification gate would accept a wrong fix):
 * - a Bearer token or a Basic credential sits inside a header value (`"Bearer <token>"`, `"Basic <base64>"`) and the
 *   prefix would be lost;
 * - `Buffer.from("user:password")` and `btoa(...)` build the Basic header, and the environment would have to hold
 *   the pair in a shape the code does not read;
 * - `scheme://user:password@host` is a URL a person may want to split into a base URL and a credential.
 * A person rebuilds each by hand.
 */
const MANUAL_SECRET_CODES: ReadonlySet<string> = new Set(["SECRET_BEARER_TOKEN", "SECRET_BASIC_AUTH", "SECRET_URL_CREDENTIAL"]);

/** The only files a `process.env` lookup can be written into; the audit also finds secrets in JSON, YAML, HTML, ... */
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;

/** Why one of the two files a secret fix edits is reached through a symbolic link in one of the trees, or `undefined`. */
function linkedEditRefusal(stepFile: string | undefined, roots: readonly string[]): string | undefined {
  if (stepFile === undefined) return undefined;
  const file = stepFile.replaceAll("\\", "/");
  return roots.flatMap((root) => [linkRefusal(root, file), linkRefusal(root, ".env.example")]).find((reason) => reason !== undefined);
}

/**
 * Why moving the literal to `process.env` would be wrong although the syntax allows it: client-side code, a seed or
 * reset script that loads no env file, or a value the code compares.
 */
function unsafeMoveReason(projectRoot: string, file: string, source: string, at: { line: string; literal: Literal } | undefined): string | undefined {
  return clientSideReason(file, source) ?? seedScriptReason(projectRoot, file, source) ?? (at === undefined ? undefined : silentChangeReason(source, at.line, at.literal));
}

/**
 * Fixer for `hardcoded-secret` (severity critical/warning). Replaces the quoted secret literal on
 * the reported line with `process.env.NAME` and documents `NAME=` (empty) in `.env.example`.
 * It never guesses: a line with several candidate literals, a template with `${}` or a multi-line
 * value is skipped. A seed or reset script that loads no env file is left manual (see {@link seedScriptReason}).
 * It does not handle a finding in a test, example, benchmark or documentation file
 * (the value there is sample data, and rewriting a fixture to read the environment would break it) nor
 * a Bearer token, a Basic credential or a URL with credentials (see {@link MANUAL_SECRET_CODES}); all stay `manual`. The secret value is only ever held in memory and never appears in a fix.
 */
export class SecretsToEnvFixer implements Fixer {
  readonly fixClass = "hardcoded-secret" as const;

  handles(issue: AgentIssue): boolean {
    return (
      issue.module === "secret-guard" &&
      issue.code.startsWith("SECRET_") &&
      !NOT_SOURCE_SECRET_CODES.has(issue.code) &&
      !MANUAL_SECRET_CODES.has(issue.code) &&
      (issue.file === undefined || SCRIPT_FILE.test(issue.file)) &&
      !(issue.file !== undefined && isNonProductionPath(issue.file))
    );
  }

  /**
   * Why a handled issue is left manual in this project: its literal is an ordinary word assigned to a
   * password-like key (see {@link ordinaryValueReason}), so the audit finding is probably a false positive; or the
   * file is client-side code that ships to a browser or an app (see {@link clientSideReason}), where an environment
   * variable cannot protect a secret. The plain-word screen skips known token formats; the client-side one applies to
   * every secret, the Bearer template fix included. The planner prints the reason on the `why:` line.
   */
  screen(issue: AgentIssue, projectRoot: string): string | undefined {
    if (issue.file === undefined || issue.line === undefined) return undefined;
    const file = issue.file.replaceAll("\\", "/");
    const refusal = linkRefusal(projectRoot, file);
    if (refusal !== undefined) return refusal;
    const source = this.read(projectRoot, file);
    if (source === undefined) return undefined;
    const reason = falsePositiveReason(issue, source);
    if (reason !== undefined) return reason;
    const line = source.split("\n")[issue.line - 1];
    const picked = line === undefined ? undefined : pickSecretLiteral(line);
    return unsafeMoveReason(projectRoot, file, source, line === undefined || picked === undefined ? undefined : { line, literal: picked.literal });
  }

  /**
   * Proposes replacing each hardcoded secret literal with a `process.env` lookup.
   *
   * @param steps - Auto-fixable `hardcoded-secret` plan steps
   * @param context - Project root and git-history source
   * @returns Fixes (flagged `removesSecret`), or skips with a reason
   */
  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    const taken = new Set<string>([...collectUsages(context.projectRoot).keys(), ...(readDocumentedKeys(context.projectRoot) ?? [])]);
    return steps.map((step): FixerResult => {
      const historyRoot = context.originalRoot ?? context.projectRoot;
      const fix = linkedEditRefusal(step.file, [historyRoot, context.projectRoot]) ?? this.fixFor(step, context.projectRoot, taken, historyRoot);
      return typeof fix === "string" ? { kind: "skip", issueId: step.issueId, reason: fix } : { kind: "fix", fix };
    });
  }

  /** The fix for one step, or the reason it is skipped. */
  private fixFor(step: PlanStep, projectRoot: string, taken: Set<string>, historyRoot: string): ProposedFix | string {
    if (step.line === undefined || step.file === undefined) return "the issue has no file/line";
    const file = step.file.replaceAll("\\", "/");
    const source = this.read(projectRoot, file);
    if (source === undefined) return `cannot read ${step.file}`;
    const lines = source.split("\n");
    const line = lines[step.line - 1];
    if (line === undefined) return `line ${step.line} not found in ${step.file}`;
    if (commentOnlyLines(source).has(step.line)) return "the secret is in a comment: delete it by hand and rotate the credential";
    const picked = pickSecretLiteral(line);
    if (picked === undefined) return "no single quoted literal on the line is unambiguously the secret";
    const { literal, type } = picked;
    const before = line.slice(0, literal.start);
    const ordinary = ordinaryValueReason(type, literal.inner, IDENT_BEFORE.exec(before)?.[1]);
    if (ordinary !== undefined) return ordinary;
    const unsafe = unsafeMoveReason(projectRoot, file, source, { line, literal });
    if (unsafe !== undefined) return unsafe;
    const offset = lines.slice(0, step.line - 1).reduce((total, earlier) => total + earlier.length + 1, 0) + literal.start;
    const position = notAnExpressionReason(file, source, offset);
    if (position !== undefined) return position;
    const schemeMatch = SCHEME_LITERAL.exec(literal.inner);
    const decision = schemeMatch?.[1] === undefined || schemeMatch[2] === undefined ? undefined : decideScheme(literal.inner, schemeMatch[1], schemeMatch[2]);
    if (decision?.kind === "skip") return decision.reason;
    const name = uniqueName(envNameFor(before, type, decision, () => ownerOfLiteral(file, source, offset)), taken);
    taken.add(name);
    const replacement = decision === undefined ? `process.env.${name}` : `\`${decision.scheme} \${process.env.${name}}\``;
    lines[step.line - 1] = `${before}${replacement}${line.slice(literal.end)}`;
    const title = `Move secret in ${step.file}:${step.line} to process.env.${name}${decision === undefined ? "" : ' (keeps the "Bearer " prefix)'}`;
    const history = warningsFor(checkHistory(historyRoot, step.file, literal.inner), decision === undefined ? undefined : bearerWarning(name));
    const unloaded = noEnvLoaderWarning(projectRoot, name, source);
    return {
      id: `hardcoded-secret|${title}`,
      fixClass: "hardcoded-secret",
      title,
      resolves: [step.issueId],
      edits: [
        { file: step.file, content: lines.join("\n") },
        { file: ".env.example", content: buildEnvExample(projectRoot, [name]) },
      ],
      warnings: unloaded === undefined ? history : [...history, unloaded],
      removesSecret: true,
    };
  }

  private read(projectRoot: string, file: string): string | undefined {
    try {
      return readFileSync(resolveInside(projectRoot, file), "utf-8");
    } catch {
      return undefined;
    }
  }
}
