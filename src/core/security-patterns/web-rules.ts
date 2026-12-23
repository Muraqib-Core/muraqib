/**
 * Rules for the request-handling mistakes that are not SQL or a shell:
 * - SEC_NOSQL_INJECTION: request input inside a MongoDB `$where` string (it runs as JavaScript in the database);
 * - SEC_NOSQL_OPERATOR: a `req.body` value used as is in a MongoDB filter, where `{"$ne": null}` matches everything;
 * - SEC_SSRF: an outgoing request whose host the caller chooses;
 * - SEC_OPEN_REDIRECT: a redirect whose target the caller chooses;
 * - SEC_XSS: request input written into an HTML response, or a value Angular is told to trust;
 * - SEC_WEAK_HASH: a password hashed with MD5 or SHA-1.
 *
 * All are lexical: a value checked against an allow-list first is still reported (mark it with
 * `muraqib-ignore-security`), and input that passes through another function or file is not followed.
 */
import { createDirectInput } from "./direct-input.js";
import { createRequestInput, type RequestInput } from "./request-input.js";
import type { SourceView, Span } from "./source-view.js";
import type { SecurityPatternCode, SecurityPatternFinding, SecurityRule } from "./types.js";

const WHERE_OPERATOR = /\$where["']?\s*:\s*/g;
const MONGO_IMPORT = /(?:from\s+|require\s*\(\s*)["'][^"'\n]*(?:mongodb|mongoose|marsdb|mongojs|monk)[^"'\n]*["']/i;
const MONGO_CALL = /\.\s*(?:find|findOne|findOneAndUpdate|findOneAndDelete|update|updateOne|updateMany|deleteOne|deleteMany|countDocuments)\s*\(/g;
/** `{ where: ... }` is a SQL ORM's filter, not a MongoDB one. */
const ORM_FILTER = /[{,]\s*where\s*:/;
const BODY_PROPERTY = /[{,]\s*["']?[A-Za-z_$][\w$]*["']?\s*:\s*(?:req|request)\s*\.\s*body\s*\.\s*[A-Za-z_$][\w$]*\s*(?=[,}])/g;
const OUTGOING_CALL = /(?<![\w$.])(?:fetch|got|axios|needle)\s*\(|(?<![\w$.])(?:axios|got|https?|needle|superagent)\s*\.\s*(?:get|post|put|patch|delete|head|request)\s*\(/g;
const REDIRECT_CALL = /(?<![\w$])(?:(?:res|response|reply|ctx|NextResponse|Response)\s*\.\s*)redirect\s*\(|(?<![\w$.])redirect\s*\(/g;
const HTML_RESPONSE_CALL = /(?<![\w$.])(?:res|response|reply)\s*(?:\.\s*status\s*\([^()]*\)\s*)?\.\s*(?:send|write|end)\s*\(/g;
const ANGULAR_TRUST = /\.\s*bypassSecurityTrust(?:Html|Script|Url|ResourceUrl)\s*\(/g;
const PLAIN_LITERAL = /^(?:"[^"\n]*"|'[^'\n]*'|`[^`$]*`)$/;
const WEAK_HASH_CALL = /\bcreateHash\s*\(\s*["'](md5|sha-?1)["']\s*\)\s*\.\s*update\s*\(/gi;
const PASSWORD_NAME = /passw(?:or)?d|(?<![a-z])pwd(?![a-z])/i;
const CLIENT_FILE = /^\s*["']use client["']/m;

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
  for (const match of view.source.matchAll(WHERE_OPERATOR)) {
    const start = match.index + match[0].length;
    if (!view.isCode(match.index - 1) && !view.isCode(start)) continue;
    const literal = /^(?:`(?:[^`\\]|\\.)*`|(?:"[^"\n]*"|'[^'\n]*'|[\w$.]+)(?:\s*\+\s*(?:"[^"\n]*"|'[^'\n]*'|[\w$.]+))*)/.exec(view.source.slice(start))?.[0] ?? "";
    const parts = literal.startsWith("`") ? [...literal.matchAll(/\$\{([^{}]*)\}/g)].map((m) => m[1] ?? "") : literal.split("+").filter((part) => !/^\s*["']/.test(part));
    if (parts.some((part) => input.isDerivedText(part.trim()))) report(view, found, "SEC_NOSQL_INJECTION", match.index, "request input is part of a $where expression");
  }
}

function operatorFindings(view: SourceView, found: SecurityPatternFinding[]): void {
  if (!MONGO_IMPORT.test(view.source)) return;
  for (const match of view.source.matchAll(MONGO_CALL)) {
    if (!view.isCode(match.index)) continue;
    const filter = view.callArguments(match.index + match[0].lastIndexOf("("))?.[0];
    const code = filter === undefined ? "" : view.codeText(filter).trim();
    BODY_PROPERTY.lastIndex = 0;
    if (code.startsWith("{") && !ORM_FILTER.test(code) && BODY_PROPERTY.test(code)) report(view, found, "SEC_NOSQL_OPERATOR", match.index, "a request body value is used as is in a query filter");
  }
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
  for (const index of controlledUrls(view, OUTGOING_CALL, (args) => args[0])) report(view, found, "SEC_SSRF", index, "the caller chooses the URL the server requests");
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
  const html = calls(view, HTML_RESPONSE_CALL);
  if (html.length === 0) return found;
  const input = createRequestInput(view);
  for (const { index, args } of html) {
    const body = args[0];
    if (body !== undefined && /^["'`]\s*<[A-Za-z!]/.test(textOf(view, body)) && input.isRequestDerived(body)) report(view, found, "SEC_XSS", index, "request input is written into an HTML response");
  }
  return found;
};

/** SEC_WEAK_HASH. */
export const weakHashRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  for (const match of view.source.matchAll(WEAK_HASH_CALL)) {
    if (!view.isCode(match.index)) continue;
    const data = view.callArguments(match.index + match[0].length - 1)?.[0];
    if (data !== undefined && PASSWORD_NAME.test(view.codeText(data))) report(view, found, "SEC_WEAK_HASH", match.index, `a password is hashed with ${(match[1] ?? "").toUpperCase()}`);
  }
  return found;
};
