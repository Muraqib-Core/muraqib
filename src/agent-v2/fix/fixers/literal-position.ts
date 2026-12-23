/**
 * Whether a string literal can be replaced by an expression. A literal that is a type (`type Key = "..."`), an enum
 * member, the operand of `as const` or a bare JSX attribute value looks like any other on its line, but
 * `process.env.NAME` there does not compile.
 */
import { createRequire } from "node:module";
import type ts from "typescript";

const load = createRequire(import.meta.url);

/** The node that starts at `offset` and is a plain string literal, or undefined. */
function literalAt(api: typeof ts, file: ts.SourceFile, offset: number): ts.Node | undefined {
  const visit = (node: ts.Node): ts.Node | undefined => {
    if (offset < node.pos || offset >= node.end) return undefined;
    if (api.isStringLiteralLike(node) && node.getStart(file) === offset) return node;
    return api.forEachChild(node, visit);
  };
  return api.forEachChild(file, visit);
}

/**
 * Why the literal at `offset` must be left to a person, or `undefined` when an expression can take its place.
 *
 * @param fileName - The file's name; its extension selects JavaScript, TypeScript or JSX syntax
 * @param source - Full text of the file
 * @param offset - Offset of the literal's opening quote
 */
export function notAnExpressionReason(fileName: string, source: string, offset: number): string | undefined {
  // Loaded on first use: the compiler is large and most runs have no secret to move.
  const api = load("typescript") as typeof ts;
  const file = api.createSourceFile(fileName, source, api.ScriptTarget.Latest, true);
  const literal = literalAt(api, file, offset);
  if (literal === undefined) return "the literal could not be located in the parsed file";
  const { parent } = literal;
  if (api.isLiteralTypeNode(parent)) return "the literal is a type, where process.env cannot be used: change the type by hand and rotate the credential";
  if (api.isEnumMember(parent)) return "the literal is an enum member, which cannot be read from the environment: replace the enum by hand and rotate the credential";
  if ((api.isAsExpression(parent) || api.isTypeAssertionExpression(parent)) && parent.type.getText(file) === "const") return "the literal is asserted `as const`, which process.env cannot be: change it by hand and rotate the credential";
  if (api.isJsxAttribute(parent)) return "the literal is a JSX attribute value: move it by hand and rotate the credential";
  return undefined;
}
