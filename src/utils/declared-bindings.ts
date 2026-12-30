/**
 * Every way a name can be bound in a (masked) source file, counted per name: a function, a class, a
 * `const`/`let`/`var` (also inside a destructuring pattern and as a later declarator of the same statement), a
 * parameter (of a function, a method, an arrow function or a `catch` clause) and a class or object member.
 * Import specifiers are counted apart, because the audit must tell "imported" from "declared again elsewhere".
 *
 * The scan is textual and deliberately generous: it may count a word that only looks like a binding (a type name
 * in a parameter list), never miss one. Its only use is to decide that a call is NOT certainly a call to a known
 * async function, so a surplus binding only makes the audit quieter.
 */
export interface FileBindings {
  /** Bindings that are not import specifiers. */
  declared: ReadonlyMap<string, number>;
  /** Import specifiers (`import a, { b as c } from`), keyed by the local name. */
  imported: ReadonlyMap<string, number>;
}

const IDENT = "[A-Za-z_$][\\w$]*";
const MODIFIERS = "(?:(?:public|private|protected|static|override|readonly|abstract|async|get|set)[ \\t]+)*";
const NOT_A_BINDING = new Set([
  "const", "let", "var", "function", "class", "async", "await", "new", "return", "typeof", "void", "of", "in", "as",
  "extends", "implements", "readonly", "public", "private", "protected", "static", "override", "abstract", "declare",
  "true", "false", "null", "undefined", "this", "string", "number", "boolean", "unknown", "never", "object", "any",
  "if", "for", "while", "switch", "catch", "with", "else", "do", "try", "get", "set", "yield", "type", "interface",
  "default", "case", "throw", "export", "import", "from", "delete", "super",
]);
const CONDITION_KEYWORD = /(?:^|[^\w$.])(?:if|while|switch|with|for)\s*$/;
const MAX_GROUP = 4000;

function bump(map: Map<string, number>, name: string | undefined): void {
  if (name === undefined || NOT_A_BINDING.has(name)) return;
  map.set(name, (map.get(name) ?? 0) + 1);
}

/** Index of the bracket that closes the one at `open` (`(`, `[` or `{`), or -1. */
function closeOf(source: string, open: number): number {
  const end = Math.min(source.length, open + MAX_GROUP);
  let depth = 0;
  for (let i = open; i < end; i++) {
    const ch = source.charAt(i);
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if ((ch === ")" || ch === "]" || ch === "}") && --depth === 0) return i;
  }
  return -1;
}

/** Names that stand where a binding stands in a pattern or parameter list: `a, { b, c: d = 1 }, ...rest`. */
function addPatternNames(map: Map<string, number>, pattern: string): void {
  for (const match of pattern.matchAll(new RegExp(`(?<![\\w$.])(${IDENT})(?=\\s*(?:[,)}\\]=?]|$|:(?!:)))`, "g"))) bump(map, match[1]);
  // `{ key: local }`: the name after the colon.
  for (const match of pattern.matchAll(new RegExp(`:\\s*(${IDENT})(?=\\s*[,}\\])=]|\\s*$)`, "g"))) bump(map, match[1]);
}

type Counts = Map<string, number>;

/** `function f`, `class C`, `const a`, `const { a, b: c } = x`, `const [a, b] = x` and later declarators of one statement. */
function addDeclarations(declared: Counts, source: string): void {
  for (const match of source.matchAll(new RegExp(`\\b(?:function\\s*(?:\\*\\s*)?|class\\s*)(${IDENT})`, "g"))) bump(declared, match[1]);
  for (const match of source.matchAll(/\b(?:const|let|var)\s+/g)) {
    const at = match.index + match[0].length;
    const ch = source.charAt(at);
    if (ch !== "{" && ch !== "[") {
      bump(declared, new RegExp(`^${IDENT}`).exec(source.slice(at, at + 200))?.[0]);
      continue;
    }
    const close = closeOf(source, at);
    if (close !== -1) addPatternNames(declared, source.slice(at + 1, close));
  }
  // `const a = 1, b = 2`; also matches a default value, which only over-counts.
  for (const match of source.matchAll(new RegExp(`,\\s*(${IDENT})\\s*(?::[^=,;()]+)?=(?![=>])`, "g"))) bump(declared, match[1]);
}

/** Parameters of `function f(a, b)`, a method `m(a) {`, an arrow `(a, b) =>`, `catch (e)` and `x => ...`. */
function addParameters(declared: Counts, source: string): void {
  for (let open = source.indexOf("("); open !== -1; open = source.indexOf("(", open + 1)) {
    const close = closeOf(source, open);
    if (close === -1) continue;
    const before = source.slice(Math.max(0, open - 40), open);
    const isCatch = /\bcatch\s*$/.test(before);
    const opensBody = /^\s*(?::\s*[^={;]+?)?\s*(?:=>|\{)/.test(source.slice(close + 1, close + 200));
    if (isCatch || (opensBody && !CONDITION_KEYWORD.test(before))) addPatternNames(declared, source.slice(open + 1, close));
  }
  for (const match of source.matchAll(new RegExp(`(?<![\\w$.])(${IDENT})\\s*=>`, "g"))) bump(declared, match[1]);
}

/** A member at the start of a line: a property (`name = `, `name: T`) or a method (`name(args) {`, `name<T>(args): R {`). */
function addMembers(declared: Counts, source: string): void {
  // Nothing before the name may match a line break: a run of blank lines would be read again from each of its lines.
  const member = new RegExp(`^[ \\t]*${MODIFIERS}(?:\\*[ \\t]*)?(${IDENT})\\s*(?:(?:[?!]\\s*)?[:=](?![=>])|(?:<[^>\\n]*>\\s*)?(?=\\())`, "gm");
  for (const match of source.matchAll(member)) {
    const afterName = match.index + match[0].length;
    if (source.charAt(afterName) !== "(") {
      bump(declared, match[1]);
      continue;
    }
    const close = closeOf(source, afterName);
    if (close !== -1 && /^\s*(?::\s*[^={;]+?)?\s*\{/.test(source.slice(close + 1, close + 200))) bump(declared, match[1]);
  }
}

/** Local names bound by `import a, { b as c, type D } from "x"`; a type-only import binds nothing at run time. */
function addImports(imported: Counts, source: string): void {
  const isIdent = (text: string): boolean => new RegExp(`^${IDENT}$`).test(text);
  for (const match of source.matchAll(/\bimport\s+(?!\s)(type\s+(?!\s))?((?:[^\s{},*;'"`()=]+\s*,\s*)?(?:\{[^{}'"`;]*\}|\*\s*as\s+[^\s{},*;'"`()=]+)|[^\s{},*;'"`()=]+)\s*\bfrom\s*['"`]/g)) {
    if (match[1] !== undefined) continue;
    const clause = match[2] ?? "";
    for (const part of clause.replace(/\{[^}]*\}/, "").split(",")) {
      const text = part.trim().replace(/^\*\s*as\s+/, "");
      if (isIdent(text)) bump(imported, text);
    }
    for (const spec of (/\{([^}]*)\}/.exec(clause)?.[1] ?? "").split(",")) {
      const text = spec.trim().replace(/^type\s+/, "");
      const local = text.includes(" as ") ? text.slice(text.lastIndexOf(" as ") + 4).trim() : text;
      if (isIdent(local)) bump(imported, local);
    }
  }
}

/**
 * Counts every binding of every name in `source` (already masked: no strings and no comments).
 *
 * @param source - Masked source text of one file
 * @returns Binding counts, split into imports and everything else
 */
export function collectBindings(source: string): FileBindings {
  const declared: Counts = new Map();
  const imported: Counts = new Map();
  addDeclarations(declared, source);
  addParameters(declared, source);
  addMembers(declared, source);
  addImports(imported, source);
  return { declared, imported };
}
