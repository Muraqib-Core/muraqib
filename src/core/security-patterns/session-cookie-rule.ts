/**
 * SEC_SESSION_COOKIE: an `express-session` cookie with `httpOnly: false`, without `secure`, or without `maxAge` /
 * `expires`.
 *
 * Not reported: `secure` set to anything but `false` (`secure: isProduction`, `"auto"`) or assigned later
 * (`cookie.secure = true`), and options that cannot be read from the file (imported or spread objects).
 */
import { escapeRegExp, objectProperties, type Property } from "./expression-parts.js";
import { createBindings } from "./bindings.js";
import type { SourceView, Span } from "./source-view.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

const SESSION_IMPORT = /(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*["']express-session["']\s*\)|import\s+(?:\*\s*as\s+)?([A-Za-z_$][\w$]*)\s+from\s+["']express-session["'])/;

/** What is unsafe about a session's cookie, or an empty list. */
function cookieProblems(view: SourceView, cookie: Property[]): string[] {
  const value = (name: string): string | undefined => {
    const property = cookie.find((p) => p.name === name);
    return property === undefined ? undefined : view.source.slice(property.value.start, property.value.end).trim();
  };
  const problems: string[] = [];
  if (value("httpOnly") === "false") problems.push("`httpOnly` is false");
  const secure = value("secure");
  if ((secure === undefined || secure === "false") && !/\.\s*secure\s*=\s*true\b/.test(view.source)) problems.push("`secure` is not set");
  if (value("maxAge") === undefined && value("expires") === undefined) problems.push("no `maxAge` or `expires`");
  return problems;
}

function sessionCookie(view: SourceView, found: SecurityPatternFinding[]): void {
  const imported = SESSION_IMPORT.exec(view.source);
  const name = imported?.[1] ?? imported?.[2];
  if (name === undefined) return;
  const flow = createBindings(view);
  /** An object literal, written in place or held by a variable of the file. */
  const read = (span: Span, at: number): ReturnType<typeof objectProperties> => {
    const code = view.codeText(span).trim();
    const bound = /^[A-Za-z_$][\w$]*$/.test(code) ? flow.binding(code, at)?.span : undefined;
    return objectProperties(view, bound ?? span);
  };
  for (const match of view.source.matchAll(new RegExp(`(?<![\\w$.])${escapeRegExp(name)}\\s*\\(`, "g"))) {
    if (!view.isCode(match.index)) continue;
    const argument = view.callArguments(match.index + match[0].length - 1)?.[0];
    const options = argument === undefined ? undefined : read(argument, match.index);
    if (options === undefined) continue;
    const cookie = options.properties.find((p) => p.name === "cookie");
    const settings = cookie === undefined ? (options.spread ? undefined : { properties: [], spread: false }) : read(cookie.value, match.index);
    if (settings === undefined || settings.spread) continue;
    const problems = cookieProblems(view, settings.properties);
    if (problems.length > 0) found.push({ code: "SEC_SESSION_COOKIE", line: view.lineAt(match.index), detail: problems.join(", ") });
  }
}

/** Reports unsafe session cookie settings. */
export const sessionCookieRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  sessionCookie(view, found);
  return found;
};
