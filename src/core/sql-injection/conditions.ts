/**
 * What a condition proves about request input: `if (!ALLOWED.includes(sort)) return;` proves that `sort` is one of the
 * allowed values afterwards. Only checks that limit the text itself count; `if (id)` or `id.length < 10` prove nothing.
 */
import type { ts, TypeScriptCompiler } from "../../shared/typescript-compiler.js";
import { SCALAR_FUNCTIONS, VALIDATOR_FUNCTIONS } from "./catalog.js";
import { provesHarmless, provesQuoteFree } from "./safe-regex.js";
import { ALL_QUOTES, join, textTaint, UNKNOWN, type Proof, type Refinement, type Value } from "./values.js";

/** What the condition reader needs from the analysis. */
export interface ConditionContext {
  readonly ts: TypeScriptCompiler;
  /** The value of an expression at this point. */
  evaluate(node: ts.Expression): Value;
  /** The path of a variable or property (`#3.query.sort`), or `undefined` for any other expression. */
  pathOf(node: ts.Expression): string | undefined;
  /** What is proven about the parameter of a one-expression callback when it returns true, and when it returns false. */
  callbackProof(node: ts.Expression): { whenTrue: boolean; whenFalse: boolean };
  /** What a call to a function of the file proves about its arguments, or `undefined` when the call goes elsewhere. */
  callRefinement?(node: ts.CallExpression): Refinement | undefined;
}

/** A condition that proves nothing. */
export const NOTHING: Refinement = { whenTrue: [], whenFalse: [] };
const provesWhen = (result: boolean, path: string | undefined, value = UNKNOWN): Refinement => {
  if (path === undefined) return NOTHING;
  return result ? { whenTrue: [{ path, value }], whenFalse: [] } : { whenTrue: [], whenFalse: [{ path, value }] };
};
const negate = ({ whenTrue, whenFalse }: Refinement): Refinement => ({ whenTrue: whenFalse, whenFalse: whenTrue });
/** What holds when either side may be the one that was checked. */
const both = (a: readonly Proof[], b: readonly Proof[]): Proof[] =>
  a.flatMap(({ path, value }) => b.filter((other) => other.path === path).map((other) => ({ path, value: join(value, other.value) })));

/** Conversions that keep a checked text harmless: the list holds `x.toLowerCase()`, so `x` differs only in case. */
export const HARMLESS_CONVERSIONS: ReadonlySet<string> = new Set(["toLowerCase", "toUpperCase", "trim", "toString"]);

/** Removes parentheses, type assertions and `!`, which do not change a value. */
export function unwrap(api: typeof ts, node: ts.Expression): ts.Expression {
  let current = node;
  while (api.isParenthesizedExpression(current) || api.isAsExpression(current) || api.isNonNullExpression(current) || api.isSatisfiesExpression(current) || api.isTypeAssertionExpression(current)) {
    current = current.expression;
  }
  return current;
}

/** The path a checked expression stands for: `sort`, `String(sort)`, `sort.toLowerCase()` and `sort ?? ""` all check `sort`. */
function checkedPath(context: ConditionContext, expression: ts.Expression | undefined): string | undefined {
  if (expression === undefined) return undefined;
  const { ts: api } = context;
  const node = unwrap(api, expression);
  if (api.isCallExpression(node)) {
    const callee = unwrap(api, node.expression);
    if (api.isIdentifier(callee) && callee.text === "String") return checkedPath(context, node.arguments[0]);
    return api.isPropertyAccessExpression(callee) && HARMLESS_CONVERSIONS.has(callee.name.text) ? checkedPath(context, callee.expression) : undefined;
  }
  if (api.isBinaryExpression(node) && (node.operatorToken.kind === api.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === api.SyntaxKind.BarBarToken)) {
    return textTaint(context.evaluate(node.right)) === undefined ? checkedPath(context, node.left) : undefined;
  }
  return context.pathOf(node);
}

/** The argument of `Number(x)`, `+x`, or the expression itself: `isNaN` of it being false makes the whole text a number. */
function numericSubject(context: ConditionContext, expression: ts.Expression | undefined): ts.Expression | undefined {
  if (expression === undefined) return undefined;
  const { ts: api } = context;
  const node = unwrap(api, expression);
  if (api.isPrefixUnaryExpression(node) && node.operator === api.SyntaxKind.PlusToken) return node.operand;
  if (!api.isCallExpression(node)) return node;
  return api.isIdentifier(node.expression) && node.expression.text === "Number" ? node.arguments[0] : undefined;
}

function refineFunctionCall(context: ConditionContext, name: string, args: readonly ts.Expression[]): Refinement {
  if (name === "Boolean" && args[0] !== undefined) return refine(context, args[0]);
  if (name === "isNaN") return provesWhen(false, checkedPath(context, numericSubject(context, args[0])));
  if (name === "isFinite") return provesWhen(true, checkedPath(context, numericSubject(context, args[0])));
  return VALIDATOR_FUNCTIONS.has(name) ? provesWhen(true, checkedPath(context, args[0])) : NOTHING;
}

/** `Number.isInteger(x)`, `validator.isUUID(x)`, `Number.isNaN(Number(x))`. */
function refineValidator(context: ConditionContext, method: string, args: readonly ts.Expression[]): Refinement {
  const [first] = args;
  if (first === undefined) return NOTHING;
  if (method !== "isNaN") return VALIDATOR_FUNCTIONS.has(method) || method === "isFinite" ? provesWhen(true, checkedPath(context, first)) : NOTHING;
  // `Number.isNaN("1; DROP")` is false, so only `Number.isNaN(Number(x))` says something about `x`.
  const subject = numericSubject(context, first);
  return subject === undefined || subject === unwrap(context.ts, first) ? NOTHING : provesWhen(false, checkedPath(context, subject));
}

/** `list.every((x) => ALLOWED.includes(x))` and `list.some((x) => !ALLOWED.includes(x))`. */
function refineListCheck(context: ConditionContext, receiver: ts.Expression, method: "every" | "some", callback: ts.Expression | undefined): Refinement {
  if (callback === undefined) return NOTHING;
  const proof = context.callbackProof(callback);
  const isProof = method === "every" ? proof.whenTrue : proof.whenFalse;
  return isProof ? provesWhen(method === "every", checkedPath(context, receiver)) : NOTHING;
}

/** `/^[a-z]+$/.test(x)` and `x.match(/^[a-z]+$/)`. */
function refinePattern(context: ConditionContext, pattern: ts.Expression | undefined, subject: ts.Expression | undefined): Refinement {
  const regex = pattern === undefined ? undefined : context.evaluate(pattern).regex;
  if (regex === undefined || subject === undefined) return NOTHING;
  if (provesHarmless(regex)) return provesWhen(true, checkedPath(context, subject));
  // Harmless as data inside quotes only: the text may still hold spaces, `#` or `--`.
  return provesQuoteFree(regex) ? provesWhen(true, checkedPath(context, subject), { ...context.evaluate(subject), safeIn: ALL_QUOTES }) : NOTHING;
}

const MEMBERSHIP_METHODS: ReadonlySet<string> = new Set(["includes", "has", "hasOwnProperty"]);

function refineMethodCall(context: ConditionContext, receiver: ts.Expression, method: string, args: readonly ts.Expression[]): Refinement {
  const { ts: api } = context;
  const owner = unwrap(api, receiver);
  const ownerName = api.isIdentifier(owner) ? owner.text : "";
  if (ownerName === "Number" || ownerName === "validator") return refineValidator(context, method, args);
  const isOwnCall = method === "call" && api.isPropertyAccessExpression(owner) && owner.name.text === "hasOwnProperty";
  if (isOwnCall || (method === "hasOwn" && ownerName === "Object")) return provesWhen(true, checkedPath(context, args[1]));
  if (method === "every" || method === "some") return refineListCheck(context, receiver, method, args[0]);
  if (method === "test") return refinePattern(context, receiver, args[0]);
  if (method === "match") return refinePattern(context, args[0], receiver);
  // Membership in a collection that request input did not build.
  return MEMBERSHIP_METHODS.has(method) && textTaint(context.evaluate(receiver)) === undefined ? provesWhen(true, checkedPath(context, args[0])) : NOTHING;
}

/** For `list.indexOf(x) <operator> <number>`: whether a true comparison means that `x` is in the list. */
const INDEX_COMPARISONS: ReadonlyMap<string, boolean> = new Map([
  ["== -1", false], ["=== -1", false], ["< 0", false], ["!= -1", true], ["!== -1", true], ["> -1", true], [">= 0", true],
]);

function refineIndexOf(context: ConditionContext, node: ts.BinaryExpression): Refinement | undefined {
  const { ts: api } = context;
  const call = unwrap(api, node.left);
  if (!api.isCallExpression(call) || !api.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "indexOf") return undefined;
  const isFound = INDEX_COMPARISONS.get(`${node.operatorToken.getText()} ${node.right.getText()}`);
  if (isFound === undefined || textTaint(context.evaluate(call.expression.expression)) !== undefined) return NOTHING;
  return provesWhen(isFound, checkedPath(context, call.arguments[0]));
}

const SCALAR_TYPES: ReadonlySet<string> = new Set(["number", "boolean", "bigint"]);

/** `a === b`: equal to something request input did not decide, or a `typeof` that cannot hold text. */
function refineEquality(context: ConditionContext, left: ts.Expression, right: ts.Expression): Refinement {
  const { ts: api } = context;
  const typed = unwrap(api, left);
  if (api.isTypeOfExpression(typed)) {
    return api.isStringLiteralLike(right) && SCALAR_TYPES.has(right.text) ? provesWhen(true, context.pathOf(unwrap(api, typed.expression))) : NOTHING;
  }
  const trusted = (node: ts.Expression): boolean => textTaint(context.evaluate(node)) === undefined;
  if (trusted(right)) return provesWhen(true, checkedPath(context, left));
  return trusted(left) ? provesWhen(true, checkedPath(context, right)) : NOTHING;
}

function refineBinary(context: ConditionContext, node: ts.BinaryExpression): Refinement {
  const operator = node.operatorToken.getText();
  if (operator === "&&" || operator === "||") {
    const left = refine(context, node.left);
    const right = refine(context, node.right);
    return operator === "&&"
      ? { whenTrue: [...left.whenTrue, ...right.whenTrue], whenFalse: both(left.whenFalse, right.whenFalse) }
      : { whenTrue: both(left.whenTrue, right.whenTrue), whenFalse: [...left.whenFalse, ...right.whenFalse] };
  }
  if (operator === "in") return textTaint(context.evaluate(node.right)) === undefined ? provesWhen(true, checkedPath(context, node.left)) : NOTHING;
  const indexProof = refineIndexOf(context, node);
  if (indexProof !== undefined) return indexProof;
  if (operator === "===" || operator === "==") return refineEquality(context, node.left, node.right);
  return operator === "!==" || operator === "!=" ? negate(refineEquality(context, node.left, node.right)) : NOTHING;
}

/**
 * Reads a condition.
 *
 * @param context - The analysis at this point
 * @param condition - The condition
 * @returns The paths proven safe when it is true, and when it is false
 */
export function refine(context: ConditionContext, condition: ts.Expression): Refinement {
  const { ts: api } = context;
  const node = unwrap(api, condition);
  if (api.isPrefixUnaryExpression(node) && node.operator === api.SyntaxKind.ExclamationToken) return negate(refine(context, node.operand));
  if (api.isBinaryExpression(node)) return refineBinary(context, node);
  if (api.isIdentifier(node)) return context.evaluate(node).refinement ?? NOTHING;
  if (!api.isCallExpression(node)) return NOTHING;
  const summarised = context.callRefinement?.(node);
  if (summarised !== undefined) return summarised;
  const callee = unwrap(api, node.expression);
  if (api.isIdentifier(callee)) return SCALAR_FUNCTIONS.has(callee.text) || VALIDATOR_FUNCTIONS.has(callee.text) ? refineFunctionCall(context, callee.text, node.arguments) : NOTHING;
  return api.isPropertyAccessExpression(callee) ? refineMethodCall(context, callee.expression, callee.name.text, node.arguments) : NOTHING;
}
