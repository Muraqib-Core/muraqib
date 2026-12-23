import { createRequire } from "node:module";
import type ts from "typescript";

/**
 * Hides every literal and comment of a source file before any of it is sent to a model. Adding a type annotation needs no
 * values, so none leave the machine; redaction by pattern cannot promise that. Each hidden piece becomes a token such as
 * `__MQ3__` (one per line of the piece, so line numbers do not move), and the tokens are swapped back locally.
 *
 * The parser is Muraqib's own `typescript`, never the one of the audited project.
 */

/** Every token the masker writes. */
export const TOKEN = /__MQ\d+__/g;

/** A source file with its values hidden. */
export interface MaskedSource {
  /** The whole file, same lines, with tokens in place of literals and comments. */
  text: string;
  /** Token to the text it replaced. */
  tokens: Map<string, string>;
  /** Contents of the string and template literals, so they can be removed from compiler messages too. */
  values: string[];
}

interface Range {
  start: number;
  end: number;
}

/** Shortest numeric literal that is hidden (a PIN or an account number; `0`, `200` or `1024` say nothing). */
const MIN_HIDDEN_NUMBER = 6;
/** Shortest literal value searched for in compiler messages. */
const MIN_MESSAGE_VALUE = 4;
/** Literal values that are also TypeScript words (`typeof x === "string"`): removing them would garble the messages. */
const TYPE_WORDS = new Set(["string", "number", "boolean", "object", "function", "undefined", "symbol", "bigint", "unknown", "never", "void", "null", "true", "false"]);

let compiler: typeof ts | undefined;

function loadCompiler(): typeof ts {
  compiler ??= createRequire(import.meta.url)("typescript") as typeof ts;
  return compiler;
}

/** Characters of delimiters at the start and end of a literal node that stay visible. */
function delimiters(api: typeof ts, node: ts.Node, text: string): readonly [number, number] | undefined {
  const kind = node.kind;
  const { SyntaxKind } = api;
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral || kind === SyntaxKind.TemplateTail) return [1, 1];
  if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle) return [1, 2];
  if (kind === SyntaxKind.RegularExpressionLiteral) return [1, text.length - text.lastIndexOf("/")];
  if (kind === SyntaxKind.JsxText) return [0, 0];
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.BigIntLiteral) return text.length >= MIN_HIDDEN_NUMBER ? [0, 0] : undefined;
  return undefined;
}

/**
 * @param file - File name (decides TS or TSX parsing)
 * @param source - File content
 * @param nextId - Returns a number no earlier token of this request used
 * @returns The masked file, or `undefined` when it cannot be parsed reliably (then nothing of it may be sent)
 */
export function maskSource(file: string, source: string, nextId: () => number): MaskedSource | undefined {
  if (source.includes("__MQ")) return undefined;
  const api = loadCompiler();
  const tree = api.createSourceFile(file, source, api.ScriptTarget.Latest, true);
  const problems = (tree as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics;
  if (problems !== undefined && problems.length > 0) return undefined;

  const literals: Range[] = [];
  const comments = new Map<number, Range>();
  const values: string[] = [];
  const addComments = (found: readonly ts.CommentRange[] | undefined): void => {
    for (const c of found ?? []) comments.set(c.pos, { start: c.pos, end: c.end });
  };
  const visit = (node: ts.Node): void => {
    if (node.kind >= api.SyntaxKind.FirstJSDocNode && node.kind <= api.SyntaxKind.LastJSDocNode) return;
    if (node.kind !== api.SyntaxKind.JsxText) {
      addComments(api.getLeadingCommentRanges(source, node.pos));
      addComments(api.getTrailingCommentRanges(source, node.end));
    }
    const start = node.kind === api.SyntaxKind.JsxText ? node.pos : node.getStart(tree);
    const raw = source.slice(start, node.end);
    const kept = delimiters(api, node, raw);
    if (kept !== undefined) {
      const range = { start: start + kept[0], end: node.end - kept[1] };
      literals.push(range);
      values.push(source.slice(range.start, range.end));
      const cooked = (node as { text?: unknown }).text;
      if (typeof cooked === "string") values.push(cooked);
      return;
    }
    for (const child of node.getChildren(tree)) visit(child);
  };
  visit(tree);

  const hidden = [...literals];
  for (const comment of comments.values()) {
    if (literals.some((l) => l.start < comment.end && comment.start < l.end)) continue;
    const block = source.startsWith("/*", comment.start);
    hidden.push({ start: comment.start + 2, end: comment.end - (block ? 2 : 0) });
  }

  const tokens = new Map<string, string>();
  let text = "";
  let at = 0;
  for (const range of hidden.sort((a, b) => a.start - b.start)) {
    if (range.start < at || range.end <= range.start) continue;
    // Odd parts are the line breaks, which stay where they are.
    const parts = source.slice(range.start, range.end).split(/(\r\n|\r|\n|\u2028|\u2029)/);
    const masked = parts.map((part, index) => {
      if (index % 2 === 1 || part.trim() === "") return part;
      const lead = /^\s*/.exec(part)?.[0] ?? "";
      const body = part.trim();
      const token = `__MQ${nextId()}__`;
      tokens.set(token, body);
      return `${lead}${token}${part.slice(lead.length + body.length)}`;
    });
    text += source.slice(at, range.start) + masked.join("");
    at = range.end;
  }
  text += source.slice(at);
  return { text, tokens, values: values.filter((v) => v.length >= MIN_MESSAGE_VALUE && !TYPE_WORDS.has(v)) };
}

/**
 * Removes literal values from a compiler message: string literal types (`'"abc"'`), template literal types, and any
 * value of the given files that the compiler quoted some other way.
 */
export function maskMessage(message: string, values: readonly string[]): string {
  let out = message.replace(/"(?:\\.|[^"\\])*(?:"|$)/g, '"[string]"').replace(/`(?:\\.|[^`\\])*(?:`|$)/g, "`[string]`");
  for (const value of [...values].sort((a, b) => b.length - a.length)) out = out.split(value).join("[string]");
  return out;
}

/** The delimiters a token must keep next to it, so nothing can be added inside a literal. */
const EDGE = /["'`/{}]/;

/**
 * Puts the hidden text back into a line the model returned.
 *
 * @param masked - The line as it was sent
 * @param reply - The line the model returned
 * @param tokens - Token to original text
 * @returns The restored line, or `undefined` when the reply added, dropped, reordered or moved into a token
 */
export function unmaskLine(masked: string, reply: string, tokens: ReadonlyMap<string, string>): string | undefined {
  const sent = [...masked.matchAll(TOKEN)];
  const got = [...reply.matchAll(TOKEN)];
  if (sent.length !== got.length) return undefined;
  if (reply.replace(TOKEN, "").includes("__MQ")) return undefined;
  for (const [index, before] of sent.entries()) {
    const after = got[index];
    if (after === undefined || after[0] !== before[0]) return undefined;
    const left = masked[before.index - 1] ?? "";
    const right = masked[before.index + before[0].length] ?? "";
    if (EDGE.test(left) && reply[after.index - 1] !== left) return undefined;
    if (EDGE.test(right) && reply[after.index + after[0].length] !== right) return undefined;
  }
  return reply.replace(TOKEN, (token) => tokens.get(token) ?? token);
}
