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

/** Properties of the same object that say whose credential it is, best first. */
const IDENTITY_KEYS: readonly string[] = ["userName", "username", "user", "login", "email", "name"];
/** Names of enclosing objects that say nothing about the credential. */
const VAGUE_NAMES: ReadonlySet<string> = new Set(["config", "cfg", "conf", "options", "opts", "settings", "data", "default", "params", "auth", "credentials", "env", "exports"]);

function nameText(api: typeof ts, name: ts.Node | undefined): string | undefined {
  return name !== undefined && (api.isIdentifier(name) || api.isStringLiteralLike(name)) ? name.text : undefined;
}

/**
 * Words that say whose credential the literal at `offset` is: the user or name written next to it in the same object
 * (`{ userName: "admin", password: "..." }`), else the name of the object itself (`database: { password: "..." }`).
 *
 * @param fileName - The file's name
 * @param source - Full text of the file
 * @param offset - Offset of the literal's opening quote
 * @returns The words, or `undefined` when the code does not say
 */
export function ownerOfLiteral(fileName: string, source: string, offset: number): string | undefined {
  const api = load("typescript") as typeof ts;
  const file = api.createSourceFile(fileName, source, api.ScriptTarget.Latest, true);
  const property = literalAt(api, file, offset)?.parent;
  if (property === undefined || !api.isPropertyAssignment(property)) return undefined;
  const object = property.parent;
  for (const key of IDENTITY_KEYS) {
    for (const sibling of object.properties) {
      if (sibling === property || !api.isPropertyAssignment(sibling) || nameText(api, sibling.name) !== key || !api.isStringLiteralLike(sibling.initializer)) continue;
      const value = sibling.initializer.text.split("@")[0] ?? "";
      if (/^[A-Za-z][\w .-]{0,30}$/.test(value)) return value;
    }
  }
  const holder = object.parent;
  const holderName = api.isPropertyAssignment(holder) || api.isVariableDeclaration(holder) ? nameText(api, holder.name) : undefined;
  return holderName === undefined || VAGUE_NAMES.has(holderName.toLowerCase()) ? undefined : holderName;
}
