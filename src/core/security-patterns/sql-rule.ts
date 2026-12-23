/**
 * SEC_SQL_CONCAT: SQL built from request input by concatenation or interpolation and passed to a query method.
 *
 * Reported: `.query(...)`, `.execute(...)`, `.raw(...)`, `.$queryRawUnsafe(...)` and `.$executeRawUnsafe(...)` (pg,
 * mysql2, sequelize, knex, TypeORM, Prisma) whose FIRST argument is a string or template literal that starts like a
 * SQL statement (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `WITH`, `DROP`, `TRUNCATE`, `ALTER`, `CREATE`, ...) and that
 * has a part that is request input (see `request-input.ts`): `` `SELECT * FROM users WHERE id = ${req.params.id}` ``,
 * `"... WHERE name = '" + name + "'"` after `const { name } = req.query`. It does not matter whether a values array is
 * also passed: `ORDER BY ${req.query.sort}` stays injectable next to `$1`.
 *
 * Why request input and not "any non-constant part": a trial on database libraries (TypeORM, Sequelize, Strapi) showed
 * that SQL built from internal table and column names is everywhere in them and cannot be told from a vulnerable
 * handler by looking at the text, so reporting every interpolation flagged mostly safe code.
 *
 * Not reported:
 * - a parameterized query with no interpolation (`query("SELECT ... WHERE id = $1", [id])`);
 * - a tagged template (`sql\`...\``, `prisma.$queryRaw\`...\``), whose values are bound as parameters;
 * - a first argument that is not a literal (`query(statement)`), or a literal that does not start like SQL
 *   (`query("/api/users")`, `.raw("<html>")`);
 * - parts that cannot carry input: a number, `Number(x)`, arithmetic such as `(page - 1) * PAGE_SIZE`, a CONSTANT_CASE
 *   name or one declared `const NAME = "literal"` in the file, an enum-like member (`Tables.users`), the placeholder
 *   idiom (`ids.map(() => "?").join(",")`), an escaped value (`pool.escape(x)`) or a digest (`security.hash(x)`), a
 *   nested `sql\`...\`` fragment;
 * - a value that is only a parameter of the enclosing function (`async function find(name) { db.query(`... ${name}`) }`):
 *   the caller is not followed, so the finding appears where the request is read, not here;
 * - test helpers, `scripts/`, `integration/` and `test-environment*` files (the guard does not read them) and text in
 *   comments and strings.
 */
import { createRequestInput, isNumericCoercion, type RequestInput } from "./request-input.js";
import type { SourceView, Span } from "./source-view.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

const QUERY_CALL = /\.\s*(?:query|execute|raw|\$queryRawUnsafe|\$executeRawUnsafe)\s*\(/g;
/** The start of a SQL statement, looked for at the beginning of the first literal. */
const SQL_START = /^(?:\s|\(|\/\*(?:[^*]|\*(?!\/))*\*\/|--[^\n]*\n)*(?:select|insert|update|delete|with|drop|truncate|alter|create|replace|merge|call)\b/i;
/** `const NAME = "literal"` / a number / a template with no `${}`. */
const CONSTANT_DECLARATION = /\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=\n;]+)?=\s*(?:"[^"\n]*"|'[^'\n]*'|`[^`$]*`|-?\d+(?:\.\d+)?)\s*(?:as\s+const\s*)?[;,\n]/g;
const QUOTES = "\"'`";
const NUMBER_LITERAL = /^-?\d+(?:\.\d+)?$/;
const CONSTANT_CASE = /^[A-Z][A-Z0-9_]*$/;
const ENUM_MEMBER = /^[A-Z][A-Za-z0-9_]*(?:\s*\.\s*[A-Za-z_$][\w$]*)+$/;
const PLACEHOLDER_NAME = /^(?:placeholders?|questionMarks|marks|paramPlaceholders)$/i;
const SQL_FRAGMENT = /^(?:Prisma\s*\.\s*)?(?:sql\s*`|join\s*\(|empty\b)|^sql\s*\(/;
/** `pool.escape(x)`, `mysql.escapeId(x)`, `security.hash(x)`, `md5(x)`, `sha256(x)`: the result is quoted, or a hex / base64 digest. */
const ESCAPED = /^(?:[\w$]+\s*\.\s*)*(?:escape|escapeId|hash\w*|md5|sha\d+)\s*\(/;
/** Names, numbers, parentheses and arithmetic operators only: no quote, no call, no template. */
const ARITHMETIC = /^[\w$.\s()+*/%-]+$/;
const CALL = /[\w$]\s*\(/;
const NUMERIC_OPERATOR = /[*/%]|[\w$)]\s*-\s*[\w$(]/;

function declaredConstants(view: SourceView): Set<string> {
  const names = new Set<string>();
  for (const match of view.source.matchAll(CONSTANT_DECLARATION)) if (view.isCode(match.index)) names.add(match[1] ?? "");
  return names;
}

/**
 * Whether an expression is arithmetic that always yields a number: `(page - 1) * PAGE_SIZE`. `*`, `/`, `%` and `-`
 * turn their operands into numbers (or `NaN`), a `+` outside parentheses could still join strings, so it disqualifies.
 */
function isNumericArithmetic(expression: string): boolean {
  if (!ARITHMETIC.test(expression) || CALL.test(expression) || !NUMERIC_OPERATOR.test(expression)) return false;
  let depth = 0;
  for (const ch of expression) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "+" && depth === 0) return false;
  }
  return true;
}

/** Whether a dynamic part of a statement cannot carry user input: a constant, a number, a placeholder list, an escaped value. */
function isConstantPart(raw: string, constants: ReadonlySet<string>, input: RequestInput): boolean {
  let expression = raw.trim();
  while (expression.startsWith("(") && expression.endsWith(")") && !expression.slice(1, -1).includes("(")) expression = expression.slice(1, -1).trim();
  if (expression === "" || NUMBER_LITERAL.test(expression) || isNumericCoercion(expression) || isNumericArithmetic(expression)) return true;
  // A name that looks constant is not one when the file assigns it request input.
  const holdsInput = input.isTaintedName(/^[A-Za-z_$][\w$]*/.exec(expression)?.[0] ?? "");
  if (PLACEHOLDER_NAME.test(expression) || constants.has(expression)) return true;
  if (!holdsInput && (CONSTANT_CASE.test(expression) || ENUM_MEMBER.test(expression))) return true;
  if (SQL_FRAGMENT.test(expression) || (ESCAPED.test(expression) && expression.endsWith(")"))) return true;
  return /\.map\s*\(/.test(expression) && /\.join\s*\(/.test(expression) && /["'`][?$]/.test(expression);
}

/** The `${...}` expressions of a template literal; braces inside an expression are matched. */
function templateExpressions(literal: string): string[] {
  const expressions: string[] = [];
  for (let open = literal.indexOf("${"); open !== -1; open = literal.indexOf("${", open + 2)) {
    let depth = 1;
    let end = open + 2;
    for (; end < literal.length; end++) {
      if (literal.charAt(end) === "{") depth++;
      else if (literal.charAt(end) === "}" && --depth === 0) break;
    }
    expressions.push(literal.slice(open + 2, end));
  }
  return expressions;
}

/** The parts of an argument that are joined with a top-level `+`, as `[start, end)` spans. */
function operands(view: SourceView, span: Span): Span[] {
  const parts: Span[] = [];
  let depth = 0;
  let from = span.start;
  for (let i = span.start; i < span.end; i++) {
    if (!view.isCode(i)) continue;
    const ch = view.source.charAt(i);
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "+" && depth === 0) {
      parts.push({ start: from, end: i });
      from = i + 1;
    }
  }
  parts.push({ start: from, end: span.end });
  return parts;
}

/** The non-constant parts of a statement given as the argument `span`, and how they are joined. */
function dynamicParts(view: SourceView, span: Span, constants: ReadonlySet<string>, input: RequestInput): { how: string } | undefined {
  const tainted = (expression: string): boolean => !isConstantPart(expression, constants, input) && input.isDerivedText(expression);
  const parts = operands(view, span);
  for (const part of parts) {
    const text = view.source.slice(part.start, part.end);
    const offset = text.length - text.trimStart().length;
    const first = text.charAt(offset);
    if (first === "`") {
      if (templateExpressions(text.trim()).some(tainted)) {
        return { how: parts.length > 1 ? "concatenation" : "interpolation" };
      }
    } else if (!QUOTES.includes(first) && tainted(text)) {
      return { how: "concatenation" };
    }
  }
  return undefined;
}

/** Reports SQL built by concatenation or interpolation. */
export const sqlRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  let constants: Set<string> | undefined;
  let input: RequestInput | undefined;
  for (const match of view.source.matchAll(QUERY_CALL)) {
    if (!view.isCode(match.index)) continue;
    const span = view.callArguments(match.index + match[0].length - 1)?.[0];
    if (span === undefined) continue;
    const text = view.source.slice(span.start, span.end);
    const at = span.start + (text.length - text.trimStart().length);
    if (!QUOTES.includes(view.source.charAt(at)) || view.isCode(at)) continue;
    if (!SQL_START.test(view.source.slice(at + 1, at + 300))) continue;
    constants ??= declaredConstants(view);
    input ??= createRequestInput(view);
    const dynamic = dynamicParts(view, span, constants, input);
    if (dynamic !== undefined) found.push({ code: "SEC_SQL_CONCAT", line: view.lineAt(match.index), detail: `the statement is built by ${dynamic.how} of request input` });
  }
  return found;
};
