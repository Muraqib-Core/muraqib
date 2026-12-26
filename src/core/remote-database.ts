/**
 * Decides when a password in source code is certainly the password of a remote database, so it can be reported as
 * `critical` instead of `warning`. Everything must be written out: a database, a public host and a password that looks
 * typed by a person or generated. In doubt the answer is "no", and the finding stays a warning. Pure: no I/O.
 */
import { isKnownExampleValue } from "../utils/known-example-values.js";
import { isPublicHostname } from "../utils/local-host.js";
import { maskLiteralsAndComments } from "../utils/code-mask.js";
import { isPlaceholder, isSamplePassword, isVariableReference, safeDecode } from "./secret-values.js";

/** Schemes of database URLs, without a driver suffix (`postgresql+psycopg2`, `mongodb+srv`). */
const DATABASE_SCHEMES: ReadonlySet<string> = new Set([
  "postgres", "postgresql", "mysql", "mysql2", "mariadb", "mongodb", "redis", "rediss", "mssql", "sqlserver", "cockroachdb",
]);

/** Shortest password that is judged; shorter ones are mostly words of a development setup. */
const MIN_REAL_PASSWORD_LENGTH = 8;

/** Text that says "this is not the real one", anywhere in a password. */
const STAND_IN_WORDS = /your|example|dummy|test|fake|mock|sample|placeholder|change-?me|replace|xxx/i;

/** A default word with only digits or symbols around it: `password123`, `Admin@2024`. */
const DECORATED_DEFAULT = /^[\d\W_]*(?:pass(?:word|wd)?|passw0rd|p@ssw(?:o|0)rd|secret|admin|root|user|postgres|mysql|mongo|redis|qwerty|welcome|letmein|demo|dev|local)[\d\W_]*$/i;

/** Whether a password looks real: long enough, letters mixed with digits or symbols, and no default or placeholder. */
function isRealPassword(password: string, user: string): boolean {
  if (password.length < MIN_REAL_PASSWORD_LENGTH || /\s/.test(password)) return false;
  if (!/\p{L}/u.test(password) || !/[^\p{L}]/u.test(password)) return false;
  if (password.toLowerCase() === user.toLowerCase() || password.includes("${")) return false;
  if (isPlaceholder(password) || isVariableReference(password) || isKnownExampleValue(password) || isSamplePassword(password)) return false;
  return !STAND_IN_WORDS.test(password) && !DECORATED_DEFAULT.test(password);
}

/** `scheme://user:password@hosts`. Groups: 1 scheme, 2 user, 3 password, 4 hosts. */
const DATABASE_URL = /(?<![a-z0-9+.-])([a-z][a-z0-9]*)(?:\+[a-z0-9]+)?:\/\/([^\s:/@'"`]*):([^\s/@'"`]+)@([^\s'"`/?#;)]+)/iy;

/** The host of `host:port` or `[ipv6]:port`. */
const withoutPort = (address: string): string => address.replace(/:\d+$/, "");

/**
 * Whether the text at `index` is a database URL with a real password and at least one public host.
 *
 * @param text - Text that holds the URL
 * @param index - Where the scheme starts
 * @returns True when all of it is certain
 */
export function isRemoteDatabaseUrl(text: string, index = 0): boolean {
  DATABASE_URL.lastIndex = index;
  const [, scheme = "", user = "", password = "", hosts = ""] = DATABASE_URL.exec(text) ?? [];
  if (!DATABASE_SCHEMES.has(scheme.toLowerCase())) return false;
  return isRealPassword(safeDecode(password), safeDecode(user)) && hosts.split(",").some((address) => isPublicHostname(withoutPort(address)));
}

/** How far around a `password` key its object is searched. */
const OBJECT_WINDOW = 4000;

/** Client constructors that only databases use. `Client` alone is left out: SSH, FTP and mail libraries have one too. */
const DATABASE_CLIENT_CALL = /\b(?:createPool|createPoolCluster|createConnection|Pool|DataSource|Sequelize)\s*\(\s*$/;

interface ObjectText {
  /** The object's own properties; nested objects, and what is outside, are blank. */
  own: string;
  /** The same text with strings and comments blank. */
  code: string;
  /** Code before the opening brace. */
  before: string;
}

/** The object literal directly around `index`, or undefined when there is none in the window. */
function enclosingObject(text: string, index: number): ObjectText | undefined {
  const from = Math.max(0, index - OBJECT_WINDOW);
  const raw = text.slice(from, index + OBJECT_WINDOW);
  const code = maskLiteralsAndComments(raw);
  let open = index - from;
  for (let depth = 0; open >= 0; open--) {
    if (code[open] === "}") depth++;
    else if (code[open] === "{" && depth-- === 0) break;
  }
  if (open < 0) return undefined;
  let depth = 0;
  let own = "";
  let ownCode = "";
  for (let i = open; i < code.length; i++) {
    if (code[i] === "}") depth--;
    if (depth === 0 && i > open) return { own, code: ownCode, before: code.slice(0, open) };
    own += depth === 1 ? (raw[i] ?? "") : " ";
    ownCode += depth === 1 ? (code[i] ?? "") : " ";
    if (code[i] === "{") depth++;
  }
  return undefined;
}

/** The quoted values of the properties called one of `names`. A key inside a comment or a string does not count. */
function literalValues(object: ObjectText, names: string): string[] {
  const property = new RegExp(`(?<![\\w$-])(["']?)(?:${names})\\1\\s*(:)\\s*(["'\`])([^"'\`\\n]+)\\3`, "gid");
  return [...object.own.matchAll(property)].flatMap((match) => (object.code[match.indices?.[2]?.[0] ?? -1] === ":" ? [match[4] ?? ""] : []));
}

function isDatabaseObject(object: ObjectText): boolean {
  if (DATABASE_CLIENT_CALL.test(object.before) || literalValues(object, "database|dialect|dbname").length > 0) return true;
  return literalValues(object, "type|client|driver|engine").some((value) => DATABASE_SCHEMES.has(value.toLowerCase()) || value === "pg");
}

/**
 * Whether a `password: "..."` property belongs to a database configuration with a literal public host:
 * `createPool({ host: "db.shop.io", user: "app", password: "..." })`.
 *
 * @param text - Text around the property
 * @param index - Where the `password` key starts
 * @param password - The quoted value
 * @returns True when all of it is certain
 */
export function isRemoteDatabasePassword(text: string, index: number, password: string): boolean {
  if (/[\w$-]/.test(text[index - 1] ?? "")) return false;
  if (/^[a-z][a-z0-9+]*:\/\//i.test(password)) return isRemoteDatabaseUrl(password);
  if (!isRealPassword(password, "")) return false;
  const object = enclosingObject(text, index);
  if (object === undefined || !isDatabaseObject(object)) return false;
  if (literalValues(object, "user|username").some((user) => user.toLowerCase() === password.toLowerCase())) return false;
  return literalValues(object, "host|hostname|server").some((host) => isPublicHostname(withoutPort(host)));
}
