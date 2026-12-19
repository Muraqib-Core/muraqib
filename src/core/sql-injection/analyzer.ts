/**
 * Follows request input through one function at a time until it reaches SQL text.
 *
 * The file is parsed with the TypeScript compiler (syntax only, no type checker) and its statements are walked in
 * order with an abstract state: branches are analysed apart and joined, loops run twice, a checked value is safe
 * only where the check holds. A nested function sees the state where it is written. Functions called by name are not
 * followed: their result counts as request input when an argument is (`Taint.through` names the function).
 */
import type ts from "typescript";
import {
  BINDING_TAG, BUILDER_RESULTS, CONTEXT_DECORATORS, DATABASE_CLASSES, DATABASE_FACTORIES, ESCAPE_FUNCTION, HANDLE_METHODS, INPUT_DECORATORS, PASSING_METHODS, parameterRole, REQUEST_DECORATORS, requestMember,
  ROUTE_METHODS, ROUTE_RECEIVER, SAFE_PIPES, SCALAR_FUNCTIONS, SCALAR_METHODS, sinkUse, STATEMENT_FUNCTIONS, STATEMENT_PROPERTIES, TEXT_FUNCTIONS,
} from "./catalog.js";
import { HARMLESS_CONVERSIONS, refine, unwrap, type ConditionContext } from "./conditions.js";
import { FlowState, Scope } from "./flow-state.js";
import { doubledQuote, stripsToHarmless } from "./safe-regex.js";
import type { SqlInjectionAnalysis, SqlInjectionFinding } from "./types.js";
import { anyTaint, concat, join, joinAll, literal, member, startsLikeSql, storedIn, textTaint, UNKNOWN, type Proof, type Taint, type Value } from "./values.js";

type FunctionNode = ts.FunctionLikeDeclaration;

/** Expressions and statements visited before a file is given up; hand-written files stay far below it. */
const MAX_STEPS = 400_000;
const MAX_SOURCE_TEXT = 60;
const ELEMENT_CALLBACKS: ReadonlySet<string> = new Set(["map", "flatMap", "filter", "find", "findLast", "forEach", "some", "every"]);
const SAME_LIST_METHODS: ReadonlySet<string> = new Set(["slice", "sort", "reverse", "toSorted", "toReversed", "flat"]);
const ONE_ELEMENT_METHODS: ReadonlySet<string> = new Set(["at", "pop", "shift"]);
const GROWING_METHODS: ReadonlySet<string> = new Set(["push", "unshift", "add"]);
/** Methods that build a text out of the receiver's text and the arguments. */
const TEXT_BUILDING_METHODS: ReadonlySet<string> = new Set(["replace", "replaceAll", "concat", "padStart", "padEnd"]);
const CONDITION_METHOD = /^(?:where|andWhere|orWhere|having)$/;
const SQL_OPERATOR = /[=<>]|\b(?:like|in|is|between)\b/i;

type MemberNode = ts.PropertyAccessExpression | ts.ElementAccessExpression;

/** The result of a list method that takes no callback, or `undefined` when the method says nothing about the elements. */
function listMethodResult(list: Value, elements: Value, method: string, args: readonly Value[]): Value | undefined {
  if (method === "join") return { taint: textTaint(elements), lead: elements.lead, composed: elements.composed };
  if (SAME_LIST_METHODS.has(method) || method === "values") return list;
  if (ONE_ELEMENT_METHODS.has(method) || method === "get") return elements;
  return method === "concat" ? { elements: joinAll([elements, ...args.map((arg) => arg.elements ?? arg)]) } : undefined;
}

/** `text.replace(/[^a-z0-9_]/gi, "")`: what is left is harmless. */
function isStrippingReplace(method: string, args: readonly Value[]): boolean {
  const [pattern, replacement] = args;
  return method.startsWith("replace") && pattern?.regex !== undefined && stripsToHarmless(pattern.regex) && replacement?.exact === true && !/[^\w.]/.test(replacement.lead ?? "");
}

/** `text.replace(/"/g, '""')` and `text.replaceAll('"', '""')`: the quote that is now safe around the text. */
function quoteDoubledBy(method: string, args: readonly Value[]): string | undefined {
  const [pattern, replacement] = args;
  if (!method.startsWith("replace") || replacement?.exact !== true) return undefined;
  const plain = method === "replaceAll" && pattern?.exact === true ? { source: pattern.lead ?? "", flags: "g" } : undefined;
  const regex = pattern?.regex ?? plain;
  return regex === undefined ? undefined : doubledQuote(regex, replacement.lead ?? "");
}

/** The result of a `replace` that makes request input safe, everywhere or between quotes. */
function safeReplacement(text: Value, method: string, args: readonly Value[]): Value | undefined {
  if (isStrippingReplace(method, args)) return UNKNOWN;
  const doubled = quoteDoubledBy(method, args);
  return doubled === undefined || text.taint === undefined ? undefined : { taint: text.taint, safeIn: doubled };
}

/** The query builder or database handle a method returns, or the rows of a query builder. */
function databaseObject(receiver: Value, method: string): Value | undefined {
  if (method === "createQueryBuilder") return { kind: "queryBuilder" };
  if (receiver.kind === "queryBuilder") return BUILDER_RESULTS.test(method) ? UNKNOWN : receiver;
  if (receiver.kind === "database" && HANDLE_METHODS.has(method)) return receiver;
  return DATABASE_FACTORIES.has(method) ? { kind: "database" } : undefined;
}

class StepLimitError extends Error {}

/** States waiting for the end of a loop or `switch`. */
interface Jumps {
  breaks: FlowState[];
  continues: FlowState[] | undefined;
}

/** Analyses one parsed file. */
class FileAnalysis implements ConditionContext {
  private readonly findings = new Map<string, SqlInjectionFinding>();
  private readonly deferred: Array<() => void> = [];
  private state = new FlowState();
  private scope = new Scope();
  private returns: Value[] = [];
  private jumps: Jumps[] = [];
  private variableCount = 0;
  private steps = 0;
  private insideFunction = false;

  constructor(
    readonly ts: typeof import("typescript"),
    private readonly file: ts.SourceFile,
  ) {}

  run(): SqlInjectionAnalysis {
    let complete = true;
    try {
      this.statements(this.file.statements);
      for (const analyse of this.deferred) analyse();
    } catch (error) {
      // A very deep expression can also exhaust the stack; what was found so far is still valid.
      if (!(error instanceof StepLimitError) && !(error instanceof RangeError)) throw error;
      complete = false;
    }
    return { findings: [...this.findings.values()].sort((a, b) => a.line - b.line || a.sink.localeCompare(b.sink)), complete };
  }

  private step(): void {
    if (++this.steps > MAX_STEPS) throw new StepLimitError();
  }

  private lineOf(node: ts.Node): number {
    return this.file.getLineAndCharacterOfPosition(node.getStart(this.file)).line + 1;
  }

  // ---- Variables and paths ----

  private declare(name: string, value: Value): void {
    const id = ++this.variableCount;
    this.scope.declare(name, id);
    this.state.setVariable(id, storedIn(value, name));
  }

  pathOf(expression: ts.Expression): string | undefined {
    const node = unwrap(this.ts, expression);
    if (this.ts.isIdentifier(node)) {
      const id = this.scope.resolve(node.text);
      return id === undefined ? `$${node.text}` : `#${id}`;
    }
    if (node.kind === this.ts.SyntaxKind.ThisKeyword) return "this";
    const key = this.memberName(node);
    if (key === undefined) return undefined;
    const owner = this.pathOf((node as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression);
    return owner === undefined ? undefined : `${owner}.${key}`;
  }

  /** The fixed name read by `a.name`, `a["name"]` or `a[0]`. */
  private memberName(node: ts.Expression): string | undefined {
    if (this.ts.isPropertyAccessExpression(node)) return node.name.text;
    if (!this.ts.isElementAccessExpression(node)) return undefined;
    const key = node.argumentExpression;
    return this.ts.isStringLiteralLike(key) || this.ts.isNumericLiteral(key) ? key.text : undefined;
  }

  /** The text of a plain path (`this.db.pool`), for naming a receiver. */
  private plainPath(expression: ts.Expression): string | undefined {
    const node = unwrap(this.ts, expression);
    if (this.ts.isIdentifier(node)) return node.text;
    if (node.kind === this.ts.SyntaxKind.ThisKeyword) return "this";
    if (!this.ts.isPropertyAccessExpression(node)) return undefined;
    const owner = this.plainPath(node.expression);
    return owner === undefined ? undefined : `${owner}.${node.name.text}`;
  }

  private assign(target: ts.Expression, value: Value): void {
    const node = unwrap(this.ts, target);
    if (this.ts.isIdentifier(node)) {
      const id = this.scope.resolve(node.text);
      if (id === undefined) this.state.setPath(`$${node.text}`, storedIn(value, node.text));
      else this.state.setVariable(id, storedIn(value, node.text));
      return;
    }
    if (this.ts.isObjectLiteralExpression(node) || this.ts.isArrayLiteralExpression(node)) {
      this.assignPattern(node, value);
      return;
    }
    if (!this.ts.isPropertyAccessExpression(node) && !this.ts.isElementAccessExpression(node)) return;
    const path = this.pathOf(node);
    const name = this.memberName(node);
    const owner = this.evaluate(node.expression);
    const ownerPath = this.pathOf(node.expression);
    if (owner.taint !== undefined || owner.kind !== undefined || ownerPath === undefined || ownerPath.startsWith("this")) {
      if (path !== undefined) this.state.setPath(path, value);
    } else if (name === undefined) {
      this.assign(node.expression, { ...owner, elements: owner.elements === undefined ? value : join(owner.elements, value) });
    } else {
      this.assign(node.expression, { ...owner, props: new Map(owner.props).set(name, value) });
    }
  }

  /** `({ a, b: c } = value)` and `[a, b] = value`. */
  private assignPattern(node: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression, value: Value): void {
    if (this.ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((element, index) => this.assign(element, this.property(value, String(index))));
      return;
    }
    for (const property of node.properties) {
      if (this.ts.isShorthandPropertyAssignment(property)) this.assign(property.name, this.property(value, property.name.text));
      else if (this.ts.isPropertyAssignment(property)) this.assign(property.initializer, this.property(value, property.name.getText(this.file)));
    }
  }

  /** Declares the names of a variable, a parameter or a destructuring pattern. */
  private bind(name: ts.BindingName, value: Value): void {
    if (this.ts.isIdentifier(name)) {
      this.declare(name.text, value);
      return;
    }
    name.elements.forEach((element, index) => {
      if (!this.ts.isBindingElement(element)) return;
      const key = element.propertyName ?? element.name;
      const keyText = this.ts.isIdentifier(key) || this.ts.isStringLiteralLike(key) ? key.text : undefined;
      let part: Value;
      if (element.dotDotDotToken !== undefined) part = value;
      else if (this.ts.isArrayBindingPattern(name)) part = this.property(value, String(index));
      else part = keyText === undefined ? member(value) : this.property(value, keyText, element);
      this.bind(element.name, element.initializer === undefined ? part : join(part, this.evaluate(element.initializer)));
    });
  }

  // ---- Statements ----

  private statements(list: readonly ts.Statement[]): void {
    const declarations = list.filter((statement) => this.ts.isFunctionDeclaration(statement));
    for (const { name } of declarations) if (name !== undefined) this.declare(name.text, UNKNOWN);
    for (const statement of list) {
      if (!this.state.dead && !this.ts.isFunctionDeclaration(statement)) this.statement(statement);
    }
    // Declarations are hoisted: they see the variables of the whole block, also those written after them.
    for (const declaration of declarations) this.analyseApart(declaration);
  }

  private block(list: readonly ts.Statement[]): void {
    const outer = this.scope;
    this.scope = new Scope(outer);
    this.statements(list);
    this.scope = outer;
  }

  private statement(node: ts.Statement): void {
    this.step();
    const { ts: api } = this;
    if (api.isVariableStatement(node)) this.declarations(node.declarationList);
    else if (api.isExpressionStatement(node)) this.evaluate(node.expression);
    else if (api.isReturnStatement(node)) {
      if (node.expression !== undefined) this.returns.push(this.evaluate(node.expression));
      this.state.dead = true;
    } else if (api.isThrowStatement(node)) {
      this.evaluate(node.expression);
      this.state.dead = true;
    } else if (api.isIfStatement(node)) this.ifStatement(node);
    else if (api.isBlock(node)) this.block(node.statements);
    else if (api.isSwitchStatement(node)) this.switchStatement(node);
    else if (api.isTryStatement(node)) this.tryStatement(node);
    else if (api.isBreakStatement(node)) this.jump(this.jumps.at(-1)?.breaks);
    else if (api.isContinueStatement(node)) this.jump(this.jumps.filter((jumps) => jumps.continues !== undefined).at(-1)?.continues);
    else if (api.isLabeledStatement(node)) this.statement(node.statement);
    else if (api.isIterationStatement(node, false)) this.loop(node);
    else if (api.isExportAssignment(node)) this.evaluate(node.expression);
    else if (api.isClassDeclaration(node)) this.classBody(node);
  }

  private jump(target: FlowState[] | undefined): void {
    target?.push(this.state.copy());
    this.state.dead = true;
  }

  private declarations(list: ts.VariableDeclarationList): void {
    for (const { name, initializer } of list.declarations) {
      let value = initializer === undefined ? UNKNOWN : this.evaluate(initializer);
      if (initializer !== undefined && value.taint === undefined) {
        const refinement = refine(this, initializer);
        if (refinement.whenTrue.length + refinement.whenFalse.length > 0) value = { ...value, refinement };
      }
      this.bind(name, value);
    }
  }

  /** Runs `then` where the condition is true and `otherwise` where it is false, and joins what they leave. */
  private branch<T>(condition: ts.Expression, then: () => T, otherwise: () => T): [T, T] {
    this.evaluate(condition);
    const proof = refine(this, condition);
    const falseState = this.state.copy();
    this.state.apply(proof.whenTrue);
    const whenTrue = then();
    const trueState = this.state;
    this.state = falseState;
    this.state.apply(proof.whenFalse);
    const whenFalse = otherwise();
    this.state = trueState.meet(this.state);
    return [whenTrue, whenFalse];
  }

  private ifStatement(node: ts.IfStatement): void {
    this.branch(node.expression, () => this.block([node.thenStatement]), () => {
      if (node.elseStatement !== undefined) this.block([node.elseStatement]);
    });
  }

  private switchStatement(node: ts.SwitchStatement): void {
    this.evaluate(node.expression);
    const subject = this.pathOf(node.expression);
    const trusted = node.caseBlock.clauses.every((clause) => !this.ts.isCaseClause(clause) || textTaint(this.evaluate(clause.expression)) === undefined);
    const start = this.state;
    const frame: Jumps = { breaks: [], continues: undefined };
    this.jumps.push(frame);
    this.state = start.copy();
    this.state.dead = true;
    for (const clause of node.caseBlock.clauses) {
      const entry = start.copy();
      if (this.ts.isCaseClause(clause) && subject !== undefined && trusted) entry.apply([{ path: subject, value: UNKNOWN }]);
      this.state = this.state.meet(entry);
      this.block(clause.statements);
    }
    this.jumps.pop();
    const hasDefault = node.caseBlock.clauses.some((clause) => this.ts.isDefaultClause(clause));
    this.state = frame.breaks.reduce((state, other) => state.meet(other), hasDefault ? this.state : this.state.meet(start));
  }

  private tryStatement(node: ts.TryStatement): void {
    const before = this.state.copy();
    this.block(node.tryBlock.statements);
    const afterTry = this.state;
    if (node.catchClause !== undefined) {
      const interrupted = afterTry.copy();
      interrupted.dead = false;
      this.state = before.meet(interrupted);
      const outer = this.scope;
      this.scope = new Scope(outer);
      const variable = node.catchClause.variableDeclaration;
      if (variable !== undefined) this.bind(variable.name, UNKNOWN);
      this.block(node.catchClause.block.statements);
      this.scope = outer;
      this.state = afterTry.meet(this.state);
    }
    if (node.finallyBlock !== undefined) {
      const { dead } = this.state;
      this.state.dead = false;
      this.block(node.finallyBlock.statements);
      this.state.dead ||= dead;
    }
  }

  private loop(node: ts.IterationStatement): void {
    const outer = this.scope;
    this.scope = new Scope(outer);
    if (this.ts.isForStatement(node) && node.initializer !== undefined) {
      if (this.ts.isVariableDeclarationList(node.initializer)) this.declarations(node.initializer);
      else this.evaluate(node.initializer);
    }
    const frame: Jumps = { breaks: [], continues: [] };
    this.jumps.push(frame);
    // Twice, so a value built in one round is seen by the next one.
    for (let round = 0; round < 2; round++) {
      const before = this.state.copy();
      this.loopRound(node);
      this.state = (frame.continues ?? []).reduce((state, other) => state.meet(other), this.state);
      if (this.ts.isForStatement(node) && node.incrementor !== undefined && !this.state.dead) this.evaluate(node.incrementor);
      this.state = before.meet(this.state);
    }
    this.jumps.pop();
    this.state = frame.breaks.reduce((state, other) => state.meet(other), this.state);
    this.scope = outer;
  }

  private loopRound(node: ts.IterationStatement): void {
    const body = (): void => this.block([node.statement]);
    if (this.ts.isForOfStatement(node) || this.ts.isForInStatement(node)) {
      const iterated = this.evaluate(node.expression);
      const each = this.ts.isForInStatement(node) ? { taint: iterated.taint } : member(iterated);
      if (this.ts.isVariableDeclarationList(node.initializer)) for (const { name } of node.initializer.declarations) this.bind(name, each);
      else this.assign(node.initializer, each);
      body();
      return;
    }
    const condition = this.ts.isForStatement(node) ? node.condition : (node as ts.WhileStatement | ts.DoStatement).expression;
    if (condition === undefined || this.ts.isDoStatement(node)) {
      body();
      if (condition !== undefined && !this.state.dead) this.evaluate(condition);
    } else {
      this.branch(condition, body, () => undefined);
    }
  }

  // ---- Functions and classes ----

  /** Analyses a function whose call is not seen: its effect on outer variables is ignored. */
  private analyseApart(node: FunctionNode, isRoute = false): void {
    const { scope } = this;
    const analyse = (): void => {
      const saved = { state: this.state, scope: this.scope };
      this.scope = scope;
      this.state = this.state.copy();
      this.state.dead = false;
      this.callFunction(node, [], isRoute);
      this.state = saved.state;
      this.scope = saved.scope;
    };
    // At the top level, wait until every module constant is known.
    if (this.insideFunction) analyse();
    else this.deferred.push(analyse);
  }

  /** Runs a function body with the given arguments and returns what it can return. */
  private callFunction(node: FunctionNode, args: readonly Value[], isRoute = false): Value {
    if (node.body === undefined) return UNKNOWN;
    const saved = { scope: this.scope, returns: this.returns, jumps: this.jumps, inside: this.insideFunction };
    this.scope = new Scope(saved.scope);
    this.returns = [];
    this.jumps = [];
    this.insideFunction = true;
    node.parameters.forEach((parameter, index) => {
      // A value that is known wins over what the parameter's name suggests (`list.map((c) => ...)`).
      const given = args[index] ?? this.parameterValue(parameter, isRoute && index === 0 ? node.parameters.length : 0) ?? UNKNOWN;
      this.bind(parameter.name, parameter.initializer === undefined ? given : join(given, this.evaluate(parameter.initializer)));
    });
    if (this.ts.isBlock(node.body)) this.block(node.body.statements);
    else this.returns.push(this.evaluate(node.body));
    const result = joinAll(this.returns);
    this.scope = saved.scope;
    this.returns = saved.returns;
    this.jumps = saved.jumps;
    this.insideFunction = saved.inside;
    return result;
  }

  /** Runs a callback that the surrounding call may or may not invoke. */
  private callCallback(node: FunctionNode, args: readonly Value[]): Value {
    const before = this.state.copy();
    const result = this.callFunction(node, args);
    this.state.dead = false;
    this.state = before.meet(this.state);
    return result;
  }

  /** The request, or the request input, that a framework passes in this parameter. */
  private parameterValue(parameter: ts.ParameterDeclaration, routeParameters: number): Value | undefined {
    const { ts: api } = this;
    const name = api.isIdentifier(parameter.name) ? parameter.name.text : "";
    for (const decorator of api.getDecorators(parameter) ?? []) {
      const call = decorator.expression;
      if (!api.isCallExpression(call) || !api.isIdentifier(call.expression)) continue;
      const decoratorName = call.expression.text;
      if (REQUEST_DECORATORS.has(decoratorName)) return { kind: "request" };
      if (CONTEXT_DECORATORS.has(decoratorName)) return { kind: "context" };
      if (!INPUT_DECORATORS.has(decoratorName)) continue;
      const isSafe = call.arguments.some((argument) => {
        const pipe = api.isNewExpression(argument) ? argument.expression : argument;
        return api.isIdentifier(pipe) && SAFE_PIPES.has(pipe.text);
      });
      return isSafe ? UNKNOWN : { taint: { source: `@${decoratorName}() ${name}`.trim(), line: this.lineOf(parameter), via: [] } };
    }
    const type = parameter.type !== undefined && api.isTypeReferenceNode(parameter.type) ? parameter.type.typeName.getText(this.file).split(".").at(-1) : undefined;
    const role = parameterRole(name, type);
    if (role === "input") return { taint: { source: name, line: this.lineOf(parameter), via: [] } };
    if (role !== undefined) return { kind: role };
    // `router.get("/x", (request, response) => ...)` under any name; a single parameter is a Koa or Hono context.
    if (routeParameters === 0) return undefined;
    return { kind: routeParameters === 1 ? "context" : "request" };
  }

  private classBody(node: ts.ClassLikeDeclaration): void {
    for (const element of node.members) {
      if (this.ts.isPropertyDeclaration(element)) {
        if (element.initializer !== undefined) this.evaluate(element.initializer);
      } else if (this.ts.isClassStaticBlockDeclaration(element)) {
        this.block(element.body.statements);
      } else if (this.ts.isFunctionLike(element) && "body" in element) {
        this.analyseApart(element);
      }
    }
  }

  private asFunction(node: ts.Expression | undefined): ts.ArrowFunction | ts.FunctionExpression | undefined {
    if (node === undefined) return undefined;
    const inner = unwrap(this.ts, node);
    return this.ts.isArrowFunction(inner) || this.ts.isFunctionExpression(inner) ? inner : undefined;
  }

  callbackProof(node: ts.Expression): { whenTrue: boolean; whenFalse: boolean } {
    const callback = this.asFunction(node);
    const parameter = callback?.parameters[0]?.name;
    const body = callback?.body;
    if (parameter === undefined || body === undefined || !this.ts.isIdentifier(parameter)) return { whenTrue: false, whenFalse: false };
    const returned = this.ts.isBlock(body) ? body.statements.length === 1 && body.statements[0] !== undefined && this.ts.isReturnStatement(body.statements[0]) ? body.statements[0].expression : undefined : body;
    if (returned === undefined) return { whenTrue: false, whenFalse: false };
    const outer = this.scope;
    this.scope = new Scope(outer);
    this.declare(parameter.text, { taint: { source: parameter.text, line: 0, via: [] } });
    const path = this.pathOf(parameter);
    const proof = refine(this, returned);
    this.scope = outer;
    const isProven = (proofs: readonly Proof[]): boolean => proofs.some((item) => item.path === path && item.value.taint === undefined);
    return { whenTrue: isProven(proof.whenTrue), whenFalse: isProven(proof.whenFalse) };
  }

  // ---- Expressions ----

  evaluate(expression: ts.Expression): Value {
    this.step();
    const { ts: api } = this;
    const node = unwrap(api, expression);
    if (api.isStringLiteralLike(node) || api.isNumericLiteral(node)) return literal(node.text);
    if (api.isIdentifier(node)) return this.read(node);
    if (api.isPropertyAccessExpression(node) || api.isElementAccessExpression(node)) return this.readMember(node);
    if (api.isTemplateExpression(node)) return this.template(node);
    if (api.isBinaryExpression(node)) return this.binary(node);
    if (api.isCallExpression(node)) return this.call(node);
    if (api.isNewExpression(node)) return this.construct(node);
    if (api.isConditionalExpression(node)) return join(...this.branch(node.condition, () => this.evaluate(node.whenTrue), () => this.evaluate(node.whenFalse)));
    if (api.isObjectLiteralExpression(node)) return this.object(node);
    if (api.isArrayLiteralExpression(node)) return { elements: joinAll(node.elements.map((element) => (api.isSpreadElement(element) ? member(this.evaluate(element.expression)) : this.evaluate(element)))) };
    if (api.isTaggedTemplateExpression(node)) return this.taggedTemplate(node);
    if (api.isAwaitExpression(node) || api.isSpreadElement(node)) return this.evaluate(node.expression);
    if (api.isRegularExpressionLiteral(node)) {
      const end = node.text.lastIndexOf("/");
      return { regex: { source: node.text.slice(1, end), flags: node.text.slice(end + 1) } };
    }
    if (api.isArrowFunction(node) || api.isFunctionExpression(node)) {
      this.analyseApart(node);
      return UNKNOWN;
    }
    if (api.isClassExpression(node)) {
      this.classBody(node);
      return UNKNOWN;
    }
    // Everything else gives a number, a boolean or nothing known (`!x`, `-x`, `typeof x`, JSX); its parts may still hold calls.
    this.visitParts(node);
    return UNKNOWN;
  }

  private visitParts(node: ts.Node): void {
    this.ts.forEachChild(node, (child) => {
      if (this.ts.isExpression(child)) this.evaluate(child);
      else this.visitParts(child);
    });
  }

  private read(node: ts.Identifier): Value {
    const path = this.pathOf(node) ?? "";
    const known = this.state.knownPath(path);
    if (known !== undefined) return known;
    const id = this.scope.resolve(node.text);
    return id === undefined ? UNKNOWN : this.state.variable(id);
  }

  private readMember(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): Value {
    const owner = this.evaluate(node.expression);
    if (this.ts.isElementAccessExpression(node)) this.evaluate(node.argumentExpression);
    const path = this.pathOf(node);
    const known = path === undefined ? undefined : this.state.knownPath(path);
    if (known !== undefined) return known;
    const name = this.memberName(node);
    return name === undefined ? member(owner) : this.property(owner, name, node);
  }

  /** Reads `owner.name`. `node` locates the read when it is the one that takes input from the request. */
  private property(owner: Value, name: string, node?: ts.Node): Value {
    if (owner.kind === "request" || owner.kind === "context") {
      const role = requestMember(owner.kind, name);
      if (role === "request") return { kind: "request" };
      if (role === undefined) return UNKNOWN;
      const text = node !== undefined && this.ts.isPropertyAccessExpression(node) ? node.getText(this.file).replace(/\s+/g, "") : `request.${name}`;
      return { taint: { source: text.slice(0, MAX_SOURCE_TEXT), line: node === undefined ? 1 : this.lineOf(node), via: [] } };
    }
    if (owner.taint !== undefined) {
      if (name === "length" || name === "size") return UNKNOWN;
      return { taint: this.extendSource(owner.taint, name, node) };
    }
    return owner.props?.get(name) ?? (/^\d+$/.test(name) ? (owner.elements ?? UNKNOWN) : UNKNOWN);
  }

  /** `req.query` followed by `.id` is reported as `req.query.id`. */
  private extendSource(taint: Taint, name: string, node: ts.Node | undefined): Taint {
    const isDirect = node !== undefined && this.ts.isPropertyAccessExpression(node) && node.expression.getText(this.file).replace(/\s+/g, "") === taint.source;
    return isDirect ? { ...taint, source: `${taint.source}.${name}`.slice(0, MAX_SOURCE_TEXT) } : taint;
  }

  private template(node: ts.TemplateExpression): Value {
    return node.templateSpans.reduce((text, span) => concat(concat(text, this.evaluate(span.expression)), literal(span.literal.text)), literal(node.head.text));
  }

  private taggedTemplate(node: ts.TaggedTemplateExpression): Value {
    const tag = unwrap(this.ts, node.tag);
    const callee = this.ts.isCallExpression(tag) ? unwrap(this.ts, tag.expression) : tag;
    const name = this.ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText(this.file);
    const text = this.ts.isTemplateExpression(node.template) ? this.template(node.template) : literal(node.template.text);
    return BINDING_TAG.test(name) ? UNKNOWN : text;
  }

  private object(node: ts.ObjectLiteralExpression): Value {
    const props = new Map<string, Value>();
    let taint: Taint | undefined;
    for (const property of node.properties) {
      if (this.ts.isPropertyAssignment(property)) {
        const value = this.evaluate(property.initializer);
        const { name } = property;
        if (this.ts.isComputedPropertyName(name)) this.evaluate(name.expression);
        props.set(this.ts.isIdentifier(name) || this.ts.isStringLiteralLike(name) || this.ts.isNumericLiteral(name) ? name.text : "[computed]", value);
      } else if (this.ts.isShorthandPropertyAssignment(property)) {
        props.set(property.name.text, this.read(property.name));
      } else if (this.ts.isSpreadAssignment(property)) {
        const value = this.evaluate(property.expression);
        taint ??= value.taint;
        for (const [name, inner] of value.props ?? []) props.set(name, inner);
      } else {
        this.analyseApart(property);
      }
    }
    return { props, taint };
  }

  private binary(node: ts.BinaryExpression): Value {
    const { SyntaxKind } = this.ts;
    const operator = node.operatorToken.kind;
    if (operator === SyntaxKind.EqualsToken) {
      const value = this.evaluate(node.right);
      this.assign(node.left, value);
      return value;
    }
    if (operator === SyntaxKind.PlusEqualsToken) {
      const value = concat(this.evaluate(node.left), this.evaluate(node.right));
      this.assign(node.left, value);
      return value;
    }
    if (operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.BarBarToken) {
      const isAnd = operator === SyntaxKind.AmpersandAmpersandToken;
      const right = (): Value => this.evaluate(node.right);
      const left = (): Value => this.evaluate(node.left);
      const [whenTrue, whenFalse] = this.branch(node.left, isAnd ? right : left, isAnd ? () => UNKNOWN : right);
      return isAnd ? whenTrue : join(whenTrue, whenFalse);
    }
    if (operator === SyntaxKind.QuestionQuestionToken) return join(this.evaluate(node.left), this.evaluate(node.right));
    if (operator === SyntaxKind.QuestionQuestionEqualsToken || operator === SyntaxKind.BarBarEqualsToken || operator === SyntaxKind.AmpersandAmpersandEqualsToken) {
      const value = join(this.evaluate(node.left), this.evaluate(node.right));
      this.assign(node.left, value);
      return value;
    }
    const left = this.evaluate(node.left);
    const right = this.evaluate(node.right);
    if (operator === SyntaxKind.PlusToken) return concat(left, right);
    if (operator === SyntaxKind.CommaToken) return right;
    // Comparison and arithmetic give a boolean or a number; `x -= 1` also stores it.
    if (operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment) this.assign(node.left, UNKNOWN);
    return UNKNOWN;
  }

  // ---- Calls ----

  private construct(node: ts.NewExpression): Value {
    const args = (node.arguments ?? []).map((argument) => this.argument(argument));
    const name = this.ts.isIdentifier(node.expression) ? node.expression.text : "";
    const first = args[0] ?? UNKNOWN;
    if (name === "Set" || name === "Map" || name === "Array") return { elements: member(first), taint: first.taint };
    if (name === "RegExp") return first.exact === true && first.lead !== undefined ? { regex: { source: first.lead, flags: args[1]?.lead ?? "" } } : UNKNOWN;
    if (DATABASE_CLASSES.has(name)) return { kind: "database" };
    return TEXT_FUNCTIONS.has(name) ? { taint: anyTaint(first) } : UNKNOWN;
  }

  /** Evaluates an argument; a function literal is run as a callback whose parameters are unknown. */
  private argument(node: ts.Expression): Value {
    const callback = this.asFunction(node);
    if (callback === undefined) return this.evaluate(node);
    if (this.insideFunction) this.callCallback(callback, []);
    else this.analyseApart(callback);
    return UNKNOWN;
  }

  private call(node: ts.CallExpression): Value {
    const callee = unwrap(this.ts, node.expression);
    if (this.ts.isPropertyAccessExpression(callee) || (this.ts.isElementAccessExpression(callee) && this.memberName(callee) !== undefined)) {
      return this.methodCall(node, callee, this.memberName(callee) ?? "");
    }
    const immediate = this.asFunction(callee);
    if (immediate !== undefined) return this.callFunction(immediate, node.arguments.map((argument) => this.evaluate(argument)));
    const target = this.evaluate(callee);
    const args = node.arguments.map((argument) => this.argument(argument));
    if (target.taint !== undefined) return { taint: target.taint };
    const name = this.ts.isIdentifier(callee) ? callee.text : "";
    if (STATEMENT_FUNCTIONS.has(name) && this.checkSink(node, name, "statement", args[0])) return UNKNOWN;
    return this.functionResult(name, args);
  }

  /** The result of a function called by name. */
  private functionResult(name: string, args: readonly Value[]): Value {
    if (SCALAR_FUNCTIONS.has(name) || ESCAPE_FUNCTION.test(name)) return UNKNOWN;
    if (DATABASE_FACTORIES.has(name)) return { kind: "database" };
    const first = args[0] ?? UNKNOWN;
    if (TEXT_FUNCTIONS.has(name)) return name === "String" ? { ...first, elements: undefined, taint: textTaint(first) } : { taint: anyTaint(first) };
    const taint = args.map(anyTaint).find((found) => found !== undefined);
    return taint === undefined ? UNKNOWN : { taint: { ...taint, through: name === "" ? "a function" : name } };
  }

  private methodCall(node: ts.CallExpression, callee: MemberNode, method: string): Value {
    const receiver = this.evaluate(callee.expression);
    const receiverPath = this.plainPath(callee.expression);
    const callback = this.asFunction(node.arguments[0]);
    const takesElements = receiver.taint !== undefined || receiver.elements !== undefined || receiver.kind === "request" || ELEMENT_CALLBACKS.has(method) || method === "reduce";
    if (callback !== undefined && takesElements) return this.callbackMethod(node, receiver, method, callback);
    const args = this.methodArguments(node, ROUTE_METHODS.has(method) && ROUTE_RECEIVER.test(receiverPath ?? ""));
    if (receiver.kind === "request" && method === "on") {
      this.bodyListener(node, args[0]);
      return receiver;
    }
    const use = sinkUse(method, receiverPath, receiver.kind) ?? (this.isConditionText(method, args[0]) ? "builder" : undefined);
    const isReported = use !== undefined && this.checkSink(callee, method, use, args[0]);
    const handle = databaseObject(receiver, method);
    if (handle !== undefined) return handle;
    return isReported || use === "raw" || use === "database" ? UNKNOWN : this.methodResult(callee, receiver, method, args);
  }

  /** The arguments of a method call; the handlers of a route registration receive the request. */
  private methodArguments(node: ts.CallExpression, isRoute: boolean): Value[] {
    return node.arguments.map((argument) => {
      const handler = isRoute ? this.asFunction(argument) : undefined;
      if (handler === undefined) return this.argument(argument);
      this.analyseApart(handler, true);
      return UNKNOWN;
    });
  }

  /** `req.on("data", (chunk) => ...)`: the chunks of the raw body. */
  private bodyListener(node: ts.CallExpression, event: Value | undefined): void {
    const listener = this.asFunction(node.arguments[1]);
    if (listener === undefined || event?.lead !== "data") return;
    this.callCallback(listener, [{ taint: { source: "request body", line: this.lineOf(node), via: [] } }]);
  }

  /** `.where(`name = '${name}'`)` on a builder that is not known to be one: the text itself is a SQL condition. */
  private isConditionText(method: string, argument: Value | undefined): boolean {
    return CONDITION_METHOD.test(method) && argument?.composed === true && SQL_OPERATOR.test(argument.lead ?? "");
  }

  /** The result of a method that is not a database call. */
  private methodResult(callee: MemberNode, receiver: Value, method: string, args: readonly Value[]): Value {
    if (receiver.kind === "request" || receiver.kind === "context") return this.property(receiver, method, callee);
    if (SCALAR_METHODS.has(method) || SCALAR_FUNCTIONS.has(method) || ESCAPE_FUNCTION.test(method)) return UNKNOWN;
    if (GROWING_METHODS.has(method)) {
      this.assign(callee.expression, { ...receiver, elements: joinAll([...(receiver.elements === undefined ? [] : [receiver.elements]), ...args]) });
      return UNKNOWN;
    }
    const replaced = safeReplacement(receiver, method, args);
    if (replaced !== undefined) return replaced;
    const listResult = receiver.elements === undefined ? undefined : listMethodResult(receiver, receiver.elements, method, args);
    if (listResult !== undefined) return listResult;
    if (receiver.taint !== undefined) return HARMLESS_CONVERSIONS.has(method) ? receiver : { taint: receiver.taint, lead: receiver.lead, composed: receiver.composed };
    const argumentTaint = args.map(textTaint).find((taint) => taint !== undefined);
    if (receiver.lead !== undefined) {
      // A template filled in by hand: `"... WHERE a = '%s'".replace("%s", value)`.
      const added = TEXT_BUILDING_METHODS.has(method) ? argumentTaint : undefined;
      return { taint: added, lead: receiver.lead, composed: added !== undefined };
    }
    if (method === "format") return { taint: argumentTaint, lead: args[0]?.lead, composed: true };
    if (PASSING_METHODS.has(method)) return { taint: args.map(anyTaint).find((taint) => taint !== undefined) };
    return callee.expression.kind === this.ts.SyntaxKind.ThisKeyword ? this.functionResult(method, args) : UNKNOWN;
  }

  /** A method of a list, a promise or the request that is given a function literal. */
  private callbackMethod(node: ts.CallExpression, receiver: Value, method: string, callback: ts.ArrowFunction | ts.FunctionExpression): Value {
    const element = member(receiver);
    if (method === "filter" || method === "find" || method === "findLast") {
      const isProven = this.callbackProof(callback).whenTrue;
      this.callCallback(callback, [element]);
      const kept = isProven ? UNKNOWN : element;
      return method === "filter" ? { elements: kept } : kept;
    }
    if (method === "reduce") {
      const initial = node.arguments[1] === undefined ? element : this.evaluate(node.arguments[1]);
      const once = this.callCallback(callback, [initial, element]);
      return join(initial, this.callCallback(callback, [join(initial, once), element]));
    }
    const result = this.callCallback(callback, [element]);
    for (const other of node.arguments.slice(1)) this.argument(other);
    if (method === "map") return { elements: result };
    if (method === "flatMap") return { elements: result.elements ?? result };
    if (SAME_LIST_METHODS.has(method)) return receiver;
    if (method === "replace" || method === "replaceAll") return receiver;
    return method === "then" ? result : UNKNOWN;
  }

  // ---- Sinks ----

  /** Reports the statement of a database call when request input is part of its text. Returns whether it did. */
  private checkSink(node: ts.Node, sink: string, use: SqlInjectionFinding["use"], argument: Value | undefined): boolean {
    if (argument === undefined) return false;
    const inner = STATEMENT_PROPERTIES.map((name) => argument.props?.get(name)).find((value) => value !== undefined);
    const statement = use === "builder" ? argument : (inner ?? argument);
    const { taint } = statement;
    if (taint === undefined) return false;
    const isSql = startsLikeSql(statement.lead);
    if (use === "statement" && !isSql) return false;
    // What an unknown function returned may be a finished, parameterized query: without SQL text there is no evidence.
    if (use !== "statement" && !isSql && taint.through !== undefined && statement.composed !== true) return false;
    this.report(node, sink, use, taint);
    return true;
  }

  private report(node: ts.Node, sink: string, use: SqlInjectionFinding["use"], taint: Taint | undefined): void {
    if (taint === undefined) return;
    const at = this.ts.isPropertyAccessExpression(node) ? node.name : node;
    const key = `${at.getStart(this.file)}`;
    if (this.findings.has(key)) return;
    this.findings.set(key, {
      line: this.lineOf(at),
      sink,
      use,
      source: taint.source,
      sourceLine: taint.line,
      via: [...taint.via],
      ...(taint.through === undefined ? {} : { through: taint.through }),
    });
  }
}

/** Words without which a file cannot hold a finding, checked before it is parsed. */
const SINK_WORD = /\b(?:query|execute|raw|exec|prepare|run|all|get|each|unsafe|literal|\w*Raw|where|andWhere|orWhere|having|orderBy|(?:query|execute)RawUnsafe)\b/;
const SOURCE_WORD = /\b_?(?:req|request|ctx|context|c|formData|searchParams)\b|Request\b|Context\b|FormData\b|@(?:Query|Param|Body|Headers|Cookies|RawBody|UploadedFiles?|Req|Ctx)\b|(?:app|router|server|routes?|api|fastify)\s*\.\s*\w+\s*\(/i;
const SQL_WORD = /\b(?:select|insert|update|delete|with|drop|truncate|alter|create|replace|merge|call|where|order)\b|unsafe|raw|literal|query|execute|prepare/i;

/** Whether a file can hold a finding at all. Cheap, and only ever wrong on the side of parsing too much. */
export function isWorthAnalysing(content: string): boolean {
  return SINK_WORD.test(content) && SOURCE_WORD.test(content) && SQL_WORD.test(content);
}

/**
 * Finds the places in one file where request input can change a SQL statement.
 *
 * @param compiler - The TypeScript compiler module
 * @param content - The file's text
 * @param fileName - The file's name; its extension selects JavaScript, TypeScript or JSX syntax
 * @returns The findings in line order, and whether the whole file was analysed
 */
export function analyzeSqlInjection(compiler: typeof import("typescript"), content: string, fileName: string): SqlInjectionAnalysis {
  if (!isWorthAnalysing(content)) return { findings: [], complete: true };
  const source = compiler.createSourceFile(fileName, content, compiler.ScriptTarget.Latest, true);
  return new FileAnalysis(compiler, source).run();
}
