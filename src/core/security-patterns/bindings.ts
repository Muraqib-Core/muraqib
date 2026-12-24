/**
 * Looks a name up where it is used: the nearest declaration or function parameter that is visible there, plus the
 * assignments after it. Used where a rule needs to know whether a value is a parameter, a request value as it came,
 * or the object literal a variable holds. Nothing crosses files or function calls.
 */
import { boundNames } from "./request-input.js";
import type { SourceView, Span } from "./source-view.js";

/** A whole request container, or one field of the body or query string: a value that can be an object. */
const RAW_REQUEST = /^(?:await\s+)?(?:(?:req|request|ctx\s*\.\s*request)\s*(?:\?\.|\.)\s*(?:body|query)|ctx\s*\.\s*query|request\s*\.\s*json\s*\(\s*\))(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*|\s*(?:\?\.)?\[[^\]]*\])*$/;

/** How many variables deep a value is followed. */
const MAX_DEPTH = 6;

/** One place where a name gets a value. */
export interface Binding {
  readonly kind: "value" | "pattern" | "parameter";
  readonly index: number;
  /** The expression that gives the value (`value` and `pattern` bindings). */
  readonly span?: Span;
}

/** What the rules ask about values. */
export interface Bindings {
  /** The binding of `name` that is visible at `at`. */
  binding(name: string, at: number): Binding | undefined;
  /** Whether an expression is a request container or body / query field as it came in (it can be an object). */
  isRawRequest(code: string, at: number): boolean;
}

/** End of the expression that starts at `start`: the first `;`, `,` or line end outside every bracket. */
function expressionEnd(view: SourceView, start: number): number {
  let depth = 0;
  for (let i = start; i < view.source.length; i++) {
    if (!view.isCode(i)) continue;
    const ch = view.source.charAt(i);
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) {
      if (depth === 0) return i;
      depth--;
    } else if (depth === 0 && (ch === ";" || ch === ",")) return i;
    else if (depth === 0 && ch === "\n") {
      const before = view.source.slice(start, i).trimEnd();
      const after = view.source.slice(i + 1, i + 200).trimStart();
      if (before !== "" && !/[+&|?:=]$/.test(before) && !/^(?:[+&|?:]|\.[A-Za-z_$])/.test(after)) return i;
    }
  }
  return view.source.length;
}

type Scope = readonly [number, number];
type Declared = Binding & { readonly scope: Scope };
interface Assignment {
  readonly index: number;
  readonly append: boolean;
  readonly span: Span;
}
type Declare = (name: string, binding: Binding, scope: Scope) => void;

/** Every closed bracket pair of the file (opening to closing index) and the `{}` blocks among them, in order. */
function bracketPairs(view: SourceView): { closes: Map<number, number>; braces: Scope[] } {
  const closes = new Map<number, number>();
  const braces: Array<[number, number]> = [];
  const open: number[] = [];
  for (let i = 0; i < view.source.length; i++) {
    if (!view.isCode(i)) continue;
    const ch = view.source.charAt(i);
    if ("([{".includes(ch)) open.push(i);
    else if (")]}".includes(ch)) {
      const start = open.pop();
      if (start === undefined) continue;
      closes.set(start, i);
      if (ch === "}") braces.push([start, i]);
    }
  }
  return { closes, braces: braces.sort((a, b) => a[0] - b[0]) };
}

/** `const` / `let` / `var` declarations; returns where their names are, so they are not read as assignments too. */
function readDeclarations(view: SourceView, declare: Declare, scopeOf: (index: number) => Scope): Set<number> {
  const declared = new Set<number>();
  for (const match of view.source.matchAll(/\b(?:const|let|var)\s+(?:([A-Za-z_$][\w$]*)|\{([^{}]*)\}|\[([^[\]]*)\])\s*(?::\s*[^=\n;]+)?=(?![=>])/g)) {
    if (!view.isCode(match.index)) continue;
    const start = match.index + match[0].length;
    const span = { start, end: expressionEnd(view, start) };
    const name = match[1];
    declared.add(match.index + match[0].indexOf(name ?? "{"));
    const kind = name === undefined ? "pattern" : "value";
    for (const bound of name === undefined ? boundNames(match[2] ?? match[3] ?? "") : [name]) declare(bound, { kind, index: match.index, span }, scopeOf(match.index));
  }
  return declared;
}

function readAssignments(view: SourceView, declared: ReadonlySet<number>): Map<string, Assignment[]> {
  const assignments = new Map<string, Assignment[]>();
  for (const match of view.source.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*(\+?)=(?![=>])/g)) {
    if (!view.isCode(match.index) || declared.has(match.index)) continue;
    const list = assignments.get(match[1] ?? "") ?? [];
    const start = match.index + match[0].length;
    list.push({ index: match.index, append: match[2] === "+", span: { start, end: expressionEnd(view, start) } });
    assignments.set(match[1] ?? "", list);
  }
  return assignments;
}

/** The parameter list, as code, of the function whose body opens at `brace`, or `undefined` when it is not one. */
function parameterList(view: SourceView, brace: number, opens: ReadonlyMap<number, number>): string | undefined {
  let at = view.previousSignificant(brace);
  const arrow = at !== undefined && view.source.slice(at - 1, at + 1) === "=>";
  if (arrow && at !== undefined) at = view.previousSignificant(at - 1);
  if (at === undefined) return undefined;
  if (view.source.charAt(at) !== ")") return arrow ? /[A-Za-z_$][\w$]*$/.exec(view.source.slice(Math.max(0, at - 80), at + 1))?.[0] : undefined;
  const paren = opens.get(at);
  if (paren === undefined || /(?<![\w$])(?:if|for|while|switch|catch)\s*$/.test(view.source.slice(Math.max(0, paren - 10), paren))) return undefined;
  return view.codeText({ start: paren + 1, end: at });
}

/** Function parameters. */
function readParameters(view: SourceView, braces: readonly Scope[], closes: ReadonlyMap<number, number>, declare: Declare): void {
  const opens = new Map([...closes].map(([open, close]) => [close, open]));
  for (const [start, end] of braces) {
    for (const name of parameterList(view, start, opens)?.replace(/[{}[\]]/g, ",").split(",") ?? []) {
      const bare = /^\s*(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(name)?.[1];
      if (bare !== undefined) declare(bare, { kind: "parameter", index: start }, [start, end]);
    }
  }
}

/**
 * Reads a file's declarations, assignments and parameters.
 *
 * @param view - The file's view
 * @returns The value questions for that file
 */
export function createBindings(view: SourceView): Bindings {
  const { closes, braces } = bracketPairs(view);
  const scopeOf = (index: number): Scope => {
    let found: Scope = [-1, view.source.length];
    for (const pair of braces) {
      if (pair[0] >= index) break;
      if (pair[1] >= index) found = pair;
    }
    return found;
  };
  const declarations = new Map<string, Declared[]>();
  const declare: Declare = (name, binding, scope) => {
    const list = declarations.get(name) ?? [];
    list.push({ ...binding, scope });
    declarations.set(name, list);
  };
  const assignments = readAssignments(view, readDeclarations(view, declare, scopeOf));
  readParameters(view, braces, closes, declare);

  const visible = (name: string, at: number): Declared | undefined => {
    let best: Declared | undefined;
    for (const candidate of declarations.get(name) ?? []) {
      const inside = candidate.index < at && candidate.scope[0] < at && candidate.scope[1] >= at;
      if (inside && (best === undefined || candidate.index > best.index)) best = candidate;
    }
    return best;
  };

  /** The bindings that can give `name` its value at `at`: the declaration and later assignments, newest plain one wins. */
  const binding = (name: string, at: number): Binding | undefined => {
    const found = visible(name, at);
    const later = (assignments.get(name) ?? []).filter((a) => a.index < at && a.index > (found?.index ?? -1) && !a.append);
    const last = later.filter((a) => found === undefined || scopeOf(a.index)[0] === found.scope[0]).pop();
    return last === undefined ? found : { kind: "value", index: last.index, span: last.span };
  };

  const raw = (code: string, at: number, depth: number): boolean => {
    if (depth > MAX_DEPTH) return false;
    return code.split(/\|\||\?\?/).some((part) => {
      const text = part.trim();
      if (RAW_REQUEST.test(text)) return true;
      const name = /^([A-Za-z_$][\w$]*)(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*)*$/.exec(text)?.[1];
      if (name === undefined) return false;
      const found = binding(name, at);
      return found?.span !== undefined && raw(view.codeText(found.span), found.index, depth + 1);
    });
  };

  return { binding, isRawRequest: (code, at) => raw(code, at, 0) };
}
