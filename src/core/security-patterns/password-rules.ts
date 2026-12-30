/**
 * SEC_PLAINTEXT_PASSWORD: a password that is not protected by a password hash.
 *
 * Reported:
 * - a stored password compared as text (`user.password === req.body.password`, or `return stored === given` inside a
 *   `comparePassword` / `checkPassword` function);
 * - a password inserted as it came in (`users.insertOne({ password })`) in a file that never calls a password hash.
 *
 * Not reported: `bcrypt` / `argon2` / `scrypt` / PBKDF2, comparing a password with its confirmation or with a literal,
 * `.tsx` / `.jsx` and `"use client"` files, and ORM `create` / `save` (a model hook may hash).
 */
import { objectProperties } from "./expression-parts.js";
import { createBindings, type Bindings } from "./bindings.js";
import type { SourceView, Span } from "./source-view.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

const PASSWORD_NAME = /passw(?:or)?d|passwd|pwd/i;
const HASH_CALL = /(?:bcrypt|argon2)\w*\s*\.\s*\w+\s*\(|\b(?:scrypt|pbkdf2)(?:Sync)?\s*\(|hash\w*\s*\(/i;
const COMPARISON = /(?<![\w$.])([A-Za-z_$][\w$]*(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*)*)\s*[!=]==?\s*([A-Za-z_$][\w$]*(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*)*)(?![\w$([])/g;
/** A password field of a record, not of the incoming request or a form. */
const STORED = /^(?!(?:req|request|ctx|body|values|form|data|input|state|this\s*\.\s*state)\b)[\w$\s.?]*\.\s*(?:password|passwd|pwd|pass)$/i;
const NOT_A_SECRET = /^(?:null|undefined|true|false|typeof|NaN)$|\.\s*length$|confirm|repeat|retype|again|new|hash|process\s*\.\s*env/i;
const COMPARE_FUNCTION = /(?<![\w$])(?:compare|check|verify|validate|match|is)\w*(?:passw(?:or)?d|pwd)\w*\s*(?:=\s*(?:async\s*)?(?:function\s*)?|:\s*(?:async\s*)?(?:function\s*)?)?\(([^()]*)\)\s*(?::\s*[\w<>[\]| ]+)?(?:=>\s*)?\{/gi;
const INSERT_CALL = /\.\s*(?:insert|insertOne)\s*\(/g;

const finding = (view: SourceView, code: SecurityPatternFinding["code"], index: number, detail: string): SecurityPatternFinding => ({ code, line: view.lineAt(index), detail });

function comparisons(view: SourceView, found: SecurityPatternFinding[]): void {
  for (const match of view.source.matchAll(COMPARISON)) {
    if (!view.isCode(match.index)) continue;
    const left = match[1] ?? "";
    const right = match[2] ?? "";
    if (NOT_A_SECRET.test(left) || NOT_A_SECRET.test(right) || /typeof\s+$/.test(view.source.slice(Math.max(0, match.index - 8), match.index))) continue;
    const stored = (STORED.test(left) && PASSWORD_NAME.test(right)) || (STORED.test(right) && PASSWORD_NAME.test(left));
    if (stored) found.push(finding(view, "SEC_PLAINTEXT_PASSWORD", match.index, "a password is compared as plain text"));
  }
}

/** `return stored === given` inside a password comparison function. */
function compareFunctions(view: SourceView, found: SecurityPatternFinding[]): void {
  for (const match of view.source.matchAll(COMPARE_FUNCTION)) {
    if (!view.isCode(match.index)) continue;
    const [first, second] = (match[1] ?? "").split(",").map((p) => p.split(":")[0]?.trim() ?? "");
    if (first === undefined || second === undefined || first === "" || second === "" || /hash/i.test(`${first} ${second}`)) continue;
    const start = match.index + match[0].length;
    const body = view.codeText({ start, end: Math.min(view.source.length, start + 600) });
    const same = new RegExp(`return\\s+(?:${first}\\s*===?\\s*${second}|${second}\\s*===?\\s*${first})(?![\\w$.])`).exec(body);
    if (same !== null && !body.slice(0, same.index).includes("}")) found.push(finding(view, "SEC_PLAINTEXT_PASSWORD", start + same.index, "a password is compared as plain text"));
  }
}

/** Whether a stored value is a password as it came in: request input or a parameter, never the result of a call. */
function isUnhashed(view: SourceView, flow: Bindings, value: Span, at: number): boolean {
  const code = view.codeText(value).trim();
  if (!/^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*$/.test(code) || !PASSWORD_NAME.test(code)) return false;
  return flow.isRawRequest(code, at) || (/^[\w$]+$/.test(code) && flow.binding(code, at)?.kind === "parameter");
}

function storage(view: SourceView, found: SecurityPatternFinding[]): void {
  if (HASH_CALL.test(view.codeText({ start: 0, end: view.source.length }))) return;
  let flow: Bindings | undefined;
  for (const match of view.source.matchAll(INSERT_CALL)) {
    if (!view.isCode(match.index)) continue;
    let argument = view.callArguments(match.index + match[0].length - 1)?.[0];
    if (argument === undefined) continue;
    flow ??= createBindings(view);
    let at = match.index;
    const name = view.codeText(argument).trim();
    if (/^[A-Za-z_$][\w$]*$/.test(name)) {
      const bound = flow.binding(name, at);
      argument = bound?.span;
      at = bound?.index ?? at;
    }
    const property = argument === undefined ? undefined : objectProperties(view, argument)?.properties.find((p) => /^(?:password|passwd|pwd)$/i.test(p.name));
    if (property !== undefined && isUnhashed(view, flow, property.value, at)) {
      found.push(finding(view, "SEC_PLAINTEXT_PASSWORD", property.index, "a password is stored without hashing"));
    }
  }
}

/** Reports passwords that are compared or stored as text. */
export const passwordRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  if (!PASSWORD_NAME.test(view.source) && !/\.pass\b/.test(view.source)) return found;
  if (view.file.endsWith("x") || /^[ \t]*["']use client["']/m.test(view.source)) return found;
  comparisons(view, found);
  compareFunctions(view, found);
  storage(view, found);
  return found;
};
