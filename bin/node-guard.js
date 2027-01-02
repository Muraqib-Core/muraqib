// Refuses to start on a Node.js version outside the package's own `engines.node`, with a clear message instead of a
// syntax or module error from the compiled code. Plain JavaScript with old syntax on purpose: it must run on the
// versions it rejects. It only understands the comparators `>= > <= < =` joined by spaces (and `||`); a range it cannot
// read (`^`, `~`, `x`, hyphen) is never used to block anyone.
import { readFileSync } from "node:fs";

var COMPARATOR = /^(>=|<=|>|<|=)?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;
var EXIT_UNSUPPORTED_NODE = 2;

function parts(match) {
  return [Number(match[2]), match[3] === undefined ? 0 : Number(match[3]), match[4] === undefined ? 0 : Number(match[4])];
}

function compare(a, b) {
  for (var i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Whether `version` satisfies `range`. `true` for any range this function cannot read.
 * @param {string} version A Node.js version such as `20.12.0` or `v22.1.0`
 * @param {string} range An `engines.node` value such as `>=20.12.0`
 * @returns {boolean} `false` only when the range was read and the version is outside it
 */
export function satisfiesRange(version, range) {
  var current = COMPARATOR.exec(version.trim());
  if (current === null) return true;
  var have = parts(current);
  var alternatives = range.split("||");
  var anyAlternativeHolds = false;
  for (var a = 0; a < alternatives.length; a++) {
    var tokens = alternatives[a].trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;
    var holds = true;
    for (var t = 0; t < tokens.length; t++) {
      var token = COMPARATOR.exec(tokens[t]);
      if (token === null) return true;
      var order = compare(have, parts(token));
      var op = token[1] === undefined ? "=" : token[1];
      var ok = op === ">=" ? order >= 0 : op === ">" ? order > 0 : op === "<=" ? order <= 0 : op === "<" ? order < 0 : order === 0;
      if (!ok) holds = false;
    }
    if (holds) anyAlternativeHolds = true;
  }
  return anyAlternativeHolds;
}

/**
 * The message to print when `version` is outside the installed package's `engines.node`, or `undefined` when it is
 * supported, when the package declares no range or when `package.json` cannot be read.
 * @param {string} version The running Node.js version (`process.versions.node`)
 * @param {URL | string} packageJson Location of this package's `package.json`
 * @returns {string | undefined} The message, or `undefined` when nothing is wrong
 */
export function unsupportedNodeMessage(version, packageJson) {
  var range;
  try {
    var engines = JSON.parse(readFileSync(packageJson, "utf8")).engines;
    range = engines === undefined || engines === null ? undefined : engines.node;
  } catch (error) {
    return undefined;
  }
  if (typeof range !== "string" || satisfiesRange(version, range)) return undefined;
  return "muraqib needs Node.js " + range + ' (the "engines.node" of its package.json), but this is Node.js ' + version + ".\nInstall a supported Node.js version and run the command again.";
}

/**
 * Prints the message and sets exit code 2 when the running Node.js is not supported by the installed package.
 * @returns {boolean} `true` when the caller may go on
 */
export function assertSupportedNode() {
  var message = unsupportedNodeMessage(process.versions.node, new URL("../package.json", import.meta.url));
  if (message === undefined) return true;
  console.error(message);
  process.exitCode = EXIT_UNSUPPORTED_NODE;
  return false;
}

// Node.js majors below this one no longer get security fixes. Supported for now, but not in muraqib 2.0.
var OLDEST_LIVE_MAJOR = 22;

/**
 * The one-line warning for a Node.js version past its end of life, or `undefined` when there is nothing to say.
 * @param {string} version The running Node.js version (`process.versions.node`)
 * @returns {string | undefined} The warning, or `undefined` for a live or unreadable version
 */
export function endOfLifeNodeMessage(version) {
  var current = COMPARATOR.exec(version.trim());
  if (current === null || Number(current[2]) >= OLDEST_LIVE_MAJOR) return undefined;
  return "muraqib: warning: Node.js " + version + " is past end of life; muraqib 2.0 will require Node.js 24.";
}

/**
 * Prints that warning on stderr. Never touches stdout or the exit code. Only the `bin/` entry points call it.
 * @returns {void}
 */
export function warnEndOfLifeNode() {
  var message = endOfLifeNodeMessage(process.versions.node);
  if (message !== undefined) console.error(message);
}
