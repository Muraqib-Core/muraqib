/**
 * Rules for the request-handling mistakes that are not SQL or a shell:
 * - SEC_NOSQL_INJECTION: request input or a function parameter inside a MongoDB `$where` string (it runs as
 *   JavaScript in the database);
 * - SEC_NOSQL_OPERATOR: a `req.body` value, or a whole `req.body` / `req.query`, used as is in a MongoDB filter, where
 *   `{"$ne": null}` matches everything;
 * - SEC_SSRF: an outgoing request whose host the caller chooses;
 * - SEC_OPEN_REDIRECT: a redirect whose target the caller chooses;
 * - SEC_XSS: request input written into an HTML response, a value Angular is told to trust, or template escaping
 *   turned off (`autoescape: false`, `noEscape: true`);
 * - SEC_WEAK_HASH: a password hashed with MD5 or SHA-1.
 *
 * All are lexical: a value checked against an allow-list first is still reported (mark it with
 * `muraqib-ignore-security`), and input that passes through another function or file is not followed.
 */
import { escapeRegExp } from "./expression-parts.js";
import { createBindings, type Bindings } from "./bindings.js";
import { createDirectInput } from "./direct-input.js";
import { isBehindOptIn } from "./opt-in-guard.js";
import { createRequestInput, type RequestInput } from "./request-input.js";
import type { SourceView, Span } from "./source-view.js";
import type { SecurityPatternCode, SecurityPatternFinding, SecurityRule } from "./types.js";

const WHERE_OPERATOR = /\$where["']?\s*:\s*/g;
const MONGO_IMPORT = /(?:from\s+|require\s*\(\s*)["'][^"'\n]*(?:mongodb|mongoose|marsdb|mongojs|monk)[^"'\n]*["']/i;
const MONGO_CALL = /\.\s*(?:find|findOne|findOneAndUpdate|findOneAndDelete|update|updateOne|updateMany|deleteOne|deleteMany|countDocuments)\s*\(/g;
/** `{ where: ... }` is a SQL ORM's filter, not a MongoDB one. */
const ORM_FILTER = /[{,]\s*where\s*:/;
const BODY_PROPERTY = /[{,]\s*["']?[A-Za-z_$][\w$]*["']?\s*:\s*(?:req|request)\s*\.\s*body\s*\.\s*[A-Za-z_$][\w$]*\s*(?=[,}])/g;
/** A whole request container as the filter, or as one of its values. */
const WHOLE_REQUEST = /^(?:req|request)\s*\.\s*(?:body|query)$|^\{(?:[^]*,)?\s*[A-Za-z_$][\w$]*\s*:\s*(?:req|request)\s*\.\s*(?:body|query)\s*[,}]/;
const OUTGOING_CALL = /(?<![\w$.])(?:fetch|got|axios|needle)\s*\(|(?<![\w$.])(?:axios|got|https?|needle|superagent)\s*\.\s*(?:get|post|put|patch|delete|head|request)\s*\(/g;
const REDIRECT_CALL = /(?<![\w$])(?:(?:res|response|reply|ctx|NextResponse|Response)\s*\.\s*)redirect\s*\(|(?<![\w$.])redirect\s*\(/g;
const HTML_RESPONSE_CALL = /(?<![\w$.])(?:res|response|reply)\s*(?:\.\s*status\s*\([^()]*\)\s*)?\.\s*(?:send|write|end)\s*\(/g;
const ANGULAR_TRUST = /\.\s*bypassSecurityTrust(?:Html|Script|Url|ResourceUrl)\s*\(/g;
const PLAIN_LITERAL = /^(?:"[^"\n]*"|'[^'\n]*'|`[^`$]*`)$/;
const WEAK_HASH_CALL = /\bcreateHash\s*\(\s*["'](md5|sha-?1)["']\s*\)/gi;
const WEAK_HASH_FUNCTION = /(?<![\w$.])(md5|sha1)\s*\(/gi;
const AUTOESCAPE = /(?<![\w$])(?:autoescape\s*:\s*false|noEscape\s*:\s*true)(?![\w$])/g;
const TEMPLATE_ENGINE = /swig|nunjucks|handlebars/i;
const PASSWORD_NAME = /passw(?:or)?d|(?<![a-z])pwd(?![a-z])/i;
const CLIENT_FILE = /^[ \t]*["']use client["']/m;

interface Call {
  index: number;
  args: Span[];
}

function calls(view: SourceView, pattern: RegExp): Call[] {
  const found: Call[] = [];
  for (const match of view.source.matchAll(pattern)) {
    if (!view.isCode(match.index)) continue;
    const args = view.callArguments(match.index + match[0].lastIndexOf("("));
    if (args !== undefined) found.push({ index: match.index, args });
  }
  return found;
}

const textOf = (view: SourceView, span: Span): string => view.source.slice(span.start, span.end).trim();

/** The part of a URL expression that decides the host: the start of a template or of a concatenation. */
function hostPart(expression: string): string | undefined {
  const url = /^new\s+URL\s*\(\s*([^,)]+)/.exec(expression)?.[1] ?? expression;
  if (url.startsWith("`")) return /^`\$\{([^{}]*)\}/.exec(url)?.[1];
  return /^["']/.test(url) ? undefined : (url.split(/\s\+\s/)[0] ?? "");
}

function report(view: SourceView, found: SecurityPatternFinding[], code: SecurityPatternCode, index: number, detail: string): void {
  found.push({ code, line: view.lineAt(index), detail });
}

function whereFindings(view: SourceView, input: RequestInput, found: SecurityPatternFinding[]): void {
  let bindings: Bindings | undefined;
  const isParameter = (name: string, at: number): boolean => /^[A-Za-z_$][\w$]*$/.test(name) && (bindings ??= createBindings(view)).binding(name, at)?.kind === "parameter";
  for (const match of view.source.matchAll(WHERE_OPERATOR)) {
    const start = match.index + match[0].length;
    if (!view.isCode(match.index - 1) && !view.isCode(start)) continue;
    const literal = /^(?:`(?:[^`\\]|\\.)*`|(?:"[^"\n]*"|'[^'\n]*'|[\w$.]+)(?:\s*\+\s*(?:"[^"\n]*"|'[^'\n]*'|[\w$.]+))*)/.exec(view.source.slice(start))?.[0] ?? "";
    const parts = literal.startsWith("`") ? [...literal.matchAll(/\$\{([^{}]*)\}/g)].map((m) => m[1] ?? "") : literal.split("+").filter((part) => !/^\s*["']/.test(part));
    if (parts.some((part) => input.isDerivedText(part.trim()))) report(view, found, "SEC_NOSQL_INJECTION", match.index, "request input is part of a $where expression");
    else if (parts.some((part) => isParameter(part.trim(), match.index))) report(view, found, "SEC_NOSQL_INJECTION", match.index, "a function parameter is part of a $where expression");
  }
}

function operatorFindings(view: SourceView, found: SecurityPatternFinding[]): void {
  if (!MONGO_IMPORT.test(view.source)) return;
  for (const match of view.source.matchAll(MONGO_CALL)) {
    if (!view.isCode(match.index)) continue;
    const filter = view.callArguments(match.index + match[0].lastIndexOf("("))?.[0];
    const code = filter === undefined ? "" : view.codeText(filter).trim();
    if (WHOLE_REQUEST.test(code) && !ORM_FILTER.test(code)) report(view, found, "SEC_NOSQL_OPERATOR", match.index, "a whole request object is used in a query filter");
    BODY_PROPERTY.lastIndex = 0;
    if (code.startsWith("{") && !ORM_FILTER.test(code) && BODY_PROPERTY.test(code)) report(view, found, "SEC_NOSQL_OPERATOR", match.index, "a request body value is used as is in a query filter");
  }
}

/**
 * The URL inside a request options object (`axios({ url })`). With a `baseURL` next to it the host is taken as fixed.
 */
function urlOfOptions(view: SourceView, argument: Span): Span {
  const text = view.source.slice(argument.start, argument.end);
  if (!text.trimStart().startsWith("{") || /\bbaseURL\b/.test(view.codeText(argument))) return argument;
  const property = topLevelUrl(view, argument, text);
  if (property === undefined) return argument;
  const value = property[1] ?? "url";
  const start = argument.start + property.index + property[0].lastIndexOf(value);
  return { start, end: start + value.length };
}

/** The `url` property of the options object itself: not one inside `data`, `params` or another nested value. */
function topLevelUrl(view: SourceView, argument: Span, text: string): RegExpExecArray | undefined {
  const code = view.codeText(argument);
  let depth = 0;
  let counted = 0;
  for (const match of text.matchAll(/[{,]\s*url\b(?:\s*:\s*(`[^`]*`|[^,}\n]+))?/g)) {
    for (; counted <= match.index; counted++) {
      const char = code[counted] ?? "";
      if ("{[(".includes(char)) depth++;
      else if ("}])".includes(char)) depth--;
    }
    if (depth === 1 && view.isCode(argument.start + match.index)) return match;
  }
  return undefined;
}

/** Calls whose URL argument the caller chooses. `pick` selects the argument that holds the URL. */
function controlledUrls(view: SourceView, pattern: RegExp, pick: (args: Span[]) => Span | undefined): number[] {
  const matched = calls(view, pattern);
  if (matched.length === 0) return [];
  const isInput = createDirectInput(view);
  return matched.flatMap(({ index, args }) => {
    const url = pick(args);
    const host = url === undefined ? undefined : hostPart(textOf(view, url));
    return host !== undefined && isInput(host) ? [index] : [];
  });
}

/** SEC_NOSQL_INJECTION and SEC_NOSQL_OPERATOR. */
export const nosqlRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  if (view.source.includes("$where")) whereFindings(view, createRequestInput(view), found);
  operatorFindings(view, found);
  return found;
};

/** SEC_SSRF and SEC_OPEN_REDIRECT, in server code only. */
export const urlRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  if (CLIENT_FILE.test(view.source)) return found;
  for (const index of controlledUrls(view, OUTGOING_CALL, (args) => (args[0] === undefined ? undefined : urlOfOptions(view, args[0])))) report(view, found, "SEC_SSRF", index, "the caller chooses the URL the server requests");
  for (const index of controlledUrls(view, REDIRECT_CALL, (args) => args[args.length - 1])) report(view, found, "SEC_OPEN_REDIRECT", index, "the caller chooses the redirect target");
  return found;
};

/** SEC_XSS. */
export const xssRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  for (const { index, args } of calls(view, ANGULAR_TRUST)) {
    const value = args[0];
    if (value !== undefined && !PLAIN_LITERAL.test(textOf(view, value))) report(view, found, "SEC_XSS", index, "Angular sanitizing is turned off for a value that is not a constant");
  }
  if (TEMPLATE_ENGINE.test(view.source)) {
    for (const match of view.source.matchAll(AUTOESCAPE)) {
      if (view.isCode(match.index) && !isBehindOptIn(view, match.index)) report(view, found, "SEC_XSS", match.index, "HTML escaping is turned off for every template");
    }
  }
  const html = calls(view, HTML_RESPONSE_CALL);
  if (html.length === 0) return found;
  const input = createRequestInput(view);
  for (const { index, args } of html) {
    const body = args[0];
    if (body !== undefined && /^["'`]\s*<[A-Za-z!]/.test(textOf(view, body)) && input.isRequestDerived(body)) report(view, found, "SEC_XSS", index, "request input is written into an HTML response");
  }
  return found;
};

/** The argument of the `.update(...)` that feeds the hash created at `match`, chained or on its variable. */
function hashedData(view: SourceView, match: RegExpExecArray): Span | undefined {
  const end = match.index + match[0].length;
  const rest = view.source.slice(end, end + 500);
  const variable = /([A-Za-z_$][\w$]*)\s*=\s*(?:[\w$]+\s*\.\s*)?$/.exec(view.source.slice(Math.max(0, match.index - 60), match.index))?.[1];
  const update = /^\s*\.\s*update\s*\(/.exec(rest) ?? (variable === undefined ? null : new RegExp(`(?<![\\w$.])${escapeRegExp(variable)}\\s*\\.\\s*update\\s*\\(`).exec(rest));
  return update === null ? undefined : view.callArguments(end + update.index + update[0].length - 1)?.[0];
}

/** SEC_WEAK_HASH. */
export const weakHashRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  // A Have I Been Pwned range lookup needs the SHA-1 of the password.
  if (/pwned|hibp/i.test(view.source)) return found;
  const check = (match: RegExpExecArray, data: Span | undefined): void => {
    if (data !== undefined && PASSWORD_NAME.test(view.codeText(data))) report(view, found, "SEC_WEAK_HASH", match.index, `a password is hashed with ${(match[1] ?? "").toUpperCase()}`);
  };
  for (const match of view.source.matchAll(WEAK_HASH_CALL)) if (view.isCode(match.index)) check(match, hashedData(view, match));
  for (const match of view.source.matchAll(WEAK_HASH_FUNCTION)) {
    const declared = /function\s+$/.test(view.source.slice(Math.max(0, match.index - 10), match.index));
    if (view.isCode(match.index) && !declared) check(match, view.callArguments(match.index + match[0].length - 1)?.[0]);
  }
  return found;
};
