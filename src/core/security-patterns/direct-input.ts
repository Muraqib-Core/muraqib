/**
 * A stricter "is this request input?" than `request-input.ts`, for sinks where a value that merely came near the
 * request is usually harmless (a redirect, an outgoing request): only a read of the request itself
 * (`req.query.to`, `query.url`, `searchParams.get("next")`) or a variable assigned directly from one.
 */
import type { SourceView } from "./source-view.js";

/** `req.query.to`, `ctx.request.body["url"]`, `body.url`, `searchParams.get("next")`. */
const DIRECT_READ =
  /^(?:(?:(?:req|request|ctx)\s*(?:\?\.|\.)\s*)*(?:body|query|params)\s*(?:\?\.\s*|\.\s*)?(?:[A-Za-z_$][\w$]*|\[[^\]]*\])|(?:(?:req|request|ctx)\s*(?:\?\.|\.)\s*)?(?:[\w$]+\s*(?:\?\.|\.)\s*)*searchParams\s*(?:\?\.|\.)\s*get\s*\([^()]*\))(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*)*/;
/** What may follow the read without changing who chooses the value: a cast, `!`, a fallback, more text appended, the end of a statement. */
const HARMLESS_TAIL = /^(?:\s+as\s+[\w$]+)?!?\s*(?:(?:\|\||\?\?|\+)[^]*)?$/;
const DECLARATION = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=\n;]+)?=\s*([^;\n]+)/g;
const DESTRUCTURING = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*(?:(?:req|request|ctx)\s*(?:\?\.|\.)\s*)*(?:body|query|params)\b(?!\s*[.[(])/g;

/** `String(x)` and `x as string` are still `x`. */
function unwrap(expression: string): string {
  const trimmed = expression.trim().replace(/^await\s+/, "");
  const call = /^String\s*\(([^()]*)\)$/.exec(trimmed);
  return call?.[1]?.trim() ?? trimmed;
}

/**
 * Reads which variables of a file hold a request value as it came.
 *
 * @param view - The file's view
 * @returns Whether an expression is request input the caller fully controls
 */
export function createDirectInput(view: SourceView): (expression: string) => boolean {
  const names = new Set<string>();
  const isRead = (expression: string): boolean => {
    const value = unwrap(expression);
    // `${req.query.host}/path`: the first part of the template decides the host.
    const head = /^`\$\{([^{}]*)\}/.exec(value)?.[1];
    if (head !== undefined) return isRead(head);
    const read = DIRECT_READ.exec(value);
    if (read !== null) return HARMLESS_TAIL.test(value.slice(read[0].length));
    const name = /^[A-Za-z_$][\w$]*/.exec(value)?.[0];
    return name !== undefined && names.has(name) && HARMLESS_TAIL.test(value.slice(name.length));
  };
  for (const match of view.source.matchAll(DESTRUCTURING)) {
    if (!view.isCode(match.index)) continue;
    for (const part of (match[1] ?? "").split(",")) {
      const name = /([A-Za-z_$][\w$]*)\s*(?:=[^]*)?$/.exec(part.trim())?.[1];
      if (name !== undefined) names.add(name);
    }
  }
  for (const match of view.source.matchAll(DECLARATION)) {
    if (view.isCode(match.index) && isRead(match[2] ?? "")) names.add(match[1] ?? "");
  }
  return isRead;
}
