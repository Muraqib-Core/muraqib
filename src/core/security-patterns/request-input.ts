/**
 * Lexical "is this value request input?" helpers shared by the rules that look for dangerous sinks (`eval`, shell
 * commands). There is no data-flow analysis: a value counts as request input when its text reads from the request
 * (`req.body.x`, `request.nextUrl.searchParams`, `ctx.query`, `c.req.param("id")`, a bare `body` / `query` / `params` /
 * `formData`), or is a variable assigned from such an expression in the same file (`const { host } = req.body`,
 * `const cmd = "ping " + req.query.host`), or a Nest handler parameter (`@Query("q") q: string`). A value that is a
 * plain parameter of a function, or passes through a function of another file, is not followed.
 */
import type { SourceView, Span } from "./source-view.js";

/** Text that reads from the request. `req.user` is request-derived too; a property key such as `query:` is not. */
const REQUEST_INPUT = /(?<![\w$.])(?:req|request)\s*(?:\?\.|\.|\[)|(?<![\w$.])(?:ctx|c)\s*\.\s*(?:req|request)\b|(?<![\w$.])ctx\s*\.\s*(?:query|params|body)\b|(?<![\w$.])(?:body|query|params|searchParams|formData)\b(?!\s*:)/;

/**
 * The stricter form for code that is compiled (`new Function`, `vm`): code generators call their own source `body` and
 * `params`, so such a name counts only when one of its properties is read (`body.code`, not `body` or `body.join("")`).
 */
export const TRACED_INPUT = /(?<![\w$.])(?:req|request)\s*(?:\?\.|\.|\[)|(?<![\w$.])(?:ctx|c)\s*\.\s*(?:req|request)\b|(?<![\w$.])ctx\s*\.\s*(?:query|params|body)\b|(?<![\w$.])(?:body|query|params)\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*(?![\w$])(?!\s*\()|(?<![\w$.])(?:searchParams|formData)\s*\.\s*get(?:All)?\s*\(/;

/** `const { a, b: c } = <expr>` (group 1: the pattern, group 2: the expression). */
const DESTRUCTURING = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*([^;\n]+)/g;
/** `const name = <expr>` (group 1: the name, group 2: the expression). */
const ASSIGNMENT = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=\n;]+)?=\s*((?:[^;\n]|(?<=[+&|?:][ \t\r]{0,20})\n|\n(?=\s*(?:[+&|?]|\.[A-Za-z_$])))+)/g;

/** `let name` / `var name`: only these can be given request input after the declaration. */
const MUTABLE_DECLARATION = /\b(?:let|var)\s+([A-Za-z_$][\w$]*)/g;
/** `name = <expr>` / `name += <expr>`; the expression is only looked at, so two assignments on a line are both seen. */
const REASSIGNMENT = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\+?=(?![=>])\s*(?=([^;\n]+))/g;

/** A Nest handler parameter: `@Query("q") q: string`, `@Param("id") readonly id`, `@Body() dto: Dto`. Group 1 is its name. */
const NEST_PARAMETER = /@(?:Query|Param|Body|Headers|Req|Request)\s*\([^)]*\)\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)/g;

/** A value turned into a number or a boolean cannot carry a command or code. */
const NUMERIC_COERCION = /^(?:Number|parseInt|parseFloat|Boolean)\s*\(/;

/** The names a destructuring pattern binds: `a, b: c, d = 1, ...rest` gives `a`, `c`, `d`, `rest`. */
export function boundNames(pattern: string): string[] {
  return pattern
    .split(",")
    .map((part) => part.trim().replace(/^\.\.\./, ""))
    .map((part) => (part.includes(":") ? part.slice(part.indexOf(":") + 1) : part))
    .map((part) => part.split("=")[0]?.trim() ?? "")
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
}

/** Whether an expression is a call that turns its argument into a number or a boolean. */
export function isNumericCoercion(expression: string): boolean {
  const trimmed = expression.trim().replace(/^\++/, "").replace(/\++$/, "").trim();
  return NUMERIC_COERCION.test(trimmed) && trimmed.endsWith(")");
}

/** What a rule asks about the request. */
export interface RequestInput {
  /** Whether any expression of the span (a template `${}` part or a concatenated operand) is request input. */
  isRequestDerived(span: Span): boolean;
  /** Whether one expression's text is request input. */
  isDerivedText(expression: string): boolean;
  /** Whether a variable of this name was assigned request input. */
  isTaintedName(name: string): boolean;
}

/** The later assignments to the file's `let` / `var` variables: `cmd = req.query.host`, `cmd += req.query.dir`. */
function reassignments(view: SourceView): Array<{ name: string; value: Span }> {
  const mutable = new Set<string>();
  for (const match of view.source.matchAll(MUTABLE_DECLARATION)) if (view.isCode(match.index)) mutable.add(match[1] ?? "");
  const found: Array<{ name: string; value: Span }> = [];
  if (mutable.size === 0) return found;
  for (const match of view.source.matchAll(REASSIGNMENT)) {
    const name = match[1] ?? "";
    const start = match.index + match[0].length;
    if (mutable.has(name) && view.isCode(match.index)) found.push({ name, value: { start, end: start + (match[2] ?? "").length } });
  }
  return found;
}

/**
 * Reads the variables of a file that hold request input and returns the question to ask about a span.
 *
 * @param view - The file's view
 * @param requestRead - What reads from the request (default: also a bare `body` / `query` / `params`; see {@link TRACED_INPUT})
 * @returns The request-input check for that file
 */
export function createRequestInput(view: SourceView, requestRead: RegExp = REQUEST_INPUT): RequestInput {
  const tainted = new Set<string>();
  const namePattern = (): RegExp | undefined => {
    if (tainted.size === 0) return undefined;
    const escaped = [...tainted].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`(?<![\\w$.])(?:${escaped.join("|")})(?![\\w$])`);
  };
  const derived = (expression: string): boolean => {
    if (isNumericCoercion(expression)) return false;
    return requestRead.test(expression) || (namePattern()?.test(expression) ?? false);
  };
  const expressionAfter = (match: RegExpExecArray, group: string): string => {
    const start = match.index + match[0].length - group.length;
    return view.codeText({ start, end: start + group.length });
  };

  for (const match of view.source.matchAll(NEST_PARAMETER)) if (view.isCode(match.index)) tainted.add(match[1] ?? "");

  const assignedLater = reassignments(view);

  // Two passes, so `const host = req.body.host; const cmd = "ping " + host;` is followed.
  for (let pass = 0; pass < 2; pass++) {
    for (const match of view.source.matchAll(DESTRUCTURING)) {
      if (!view.isCode(match.index) || !derived(expressionAfter(match, match[2] ?? ""))) continue;
      boundNames(match[1] ?? "").forEach((name) => tainted.add(name));
    }
    for (const match of view.source.matchAll(ASSIGNMENT)) {
      const name = match[1] ?? "";
      if (!view.isCode(match.index) || tainted.has(name) || !derived(expressionAfter(match, match[2] ?? ""))) continue;
      tainted.add(name);
    }
    for (const { name, value } of assignedLater) if (!tainted.has(name) && derived(view.codeText(value))) tainted.add(name);
  }

  return {
    isRequestDerived: (span) => view.codeRuns(span).some((run) => derived(run)),
    isDerivedText: (expression) => derived(expression),
    isTaintedName: (name) => tainted.has(name),
  };
}
