/**
 * Follows request input through the functions of one file until it reaches SQL text.
 *
 * The file is parsed with the TypeScript compiler (syntax only, no type checker) and its statements are walked in
 * order with an abstract state: branches are analysed apart and joined, loops run twice, a checked value is safe
 * only where the check holds. A nested function sees the state where it is written.
 *
 * A function declared in the file and called by name (a function, an arrow function in a `const`, a method of a class
 * or of an object literal) is followed through its summary ({@link FunctionSummary}): the SQL calls each parameter
 * reaches, the parameters it checks, and what it returns. Recursive functions are summarised to a fixed point. Any other function is not followed: its result counts
 * as request input when an argument is (`Taint.through` names the function).
 */
import type { ts, TypeScriptCompiler } from "../../shared/typescript-compiler.js";
import {
  BINDING_TAG, BUILDER_RESULTS, CONTEXT_DECORATORS, DATABASE_CLASSES, DATABASE_FACTORIES, ESCAPE_FUNCTION, HANDLE_METHODS, INPUT_DECORATORS, PASSING_METHODS, parameterRole, REQUEST_DECORATORS, requestMember,
  ROUTE_METHODS, ROUTE_RECEIVER, SAFE_PIPES, SCALAR_FUNCTIONS, SCALAR_METHODS, sinkUse, STATEMENT_FUNCTIONS, STATEMENT_PROPERTIES, TEXT_FUNCTIONS,
} from "./catalog.js";
import { HARMLESS_CONVERSIONS, NOTHING, refine, unwrap, type ConditionContext } from "./conditions.js";
import { FlowState, Scope } from "./flow-state.js";
import { doubledQuote, stripsToHarmless } from "./safe-regex.js";
import {
  chainOf, clampValue, DEFAULT_LIMITS, EMPTY_SUMMARY, fingerprint, intersectProofs, markerTaint, mergeSummaries, substitute, type AnalysisLimits, type CallStep, type FunctionSummary, type ParameterProof, type SummarySink,
} from "./summaries.js";
import type { SqlInjectionAnalysis, SqlInjectionFinding } from "./types.js";
import { anyTaint, concat, join, joinAll, literal, member, startsLikeSql, storedIn, textTaint, UNKNOWN, type Proof, type Refinement, type Taint, type Value } from "./values.js";

type FunctionNode = ts.FunctionLikeDeclaration;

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

/** One summary took more than its share of the file's budget. */
class SummaryLimitError extends Error {}

/** A function of the file that a call can be resolved to, with the scope it was written in. */
interface Callable {
  readonly node: FunctionNode;
  readonly scope: Scope;
  /** Name shown in a call chain: `find`, `UserRepository.find`. */
  readonly name: string;
  /** Whether it is written inside another function, so it can read request input from there. */
  readonly isNested?: boolean;
}

/** A class of the file, with the scope it was written in. */
interface ClassEntry {
  readonly node: ts.ClassLikeDeclaration;
  readonly scope: Scope;
}

/** A summary being computed. `low` is the lowest frame whose unfinished summary it used (Tarjan's low link). */
interface SummaryFrame {
  readonly node: FunctionNode;
  approx: FunctionSummary;
  low: number;
  /** Whether a call inside it used its own unfinished summary, so it needs another round. */
  isHead: boolean;
  startSteps: number;
}

/** One run of a function body for its summary: the parameter that carries the marker, and what it reached. */
interface SummaryRun {
  readonly param: number | undefined;
  readonly sinks: SummarySink[];
}

/** A way out of a function whose summary is computed: the state there, and what its return value proves. */
interface Exit {
  readonly state: FlowState;
  readonly refinement: Refinement;
  /** `true` or `false` when the function returns that literal there (`undefined` falling off the end counts as false). */
  readonly literal: boolean | undefined;
}

/** What a summary run collects about the function it runs: its exits, and the path of each plain parameter. */
interface ExitCollector {
  readonly exits: Exit[];
  paths: Array<string | undefined>;
}

/** Classes followed up an `extends` chain before giving up. */
const MAX_BASE_CLASSES = 5;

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
  /** Set when a limit or an unsettled recursion left part of the file unanalysed. */
  private incomplete = false;
  /** Functions, classes and object literals of the file, by the number of the variable that holds them. */
  private readonly functions = new Map<number, Callable>();
  private readonly classes = new Map<number, ClassEntry>();
  private readonly classNodes = new Map<ts.ClassLikeDeclaration, ClassEntry>();
  private readonly objects = new Map<number, Map<string, Callable>>();
  /** Finished summaries; `null` when a function could not be summarised within the budget. */
  private readonly summaries = new Map<FunctionNode, FunctionSummary | null>();
  /** Summaries that used an unfinished summary further down the stack, kept until that one settles. */
  private readonly tentative = new Map<FunctionNode, { summary: FunctionSummary; low: number }>();
  private readonly frames: SummaryFrame[] = [];
  private activeRun: SummaryRun | undefined;
  /** The exits of the function whose summary is computed, while its own body (not a nested function) runs. */
  private exits: Exit[] | undefined;

  constructor(
    readonly ts: TypeScriptCompiler,
    private readonly file: ts.SourceFile,
    private readonly limits: AnalysisLimits,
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
    return { findings: [...this.findings.values()].sort((a, b) => a.line - b.line || a.sink.localeCompare(b.sink)), complete: complete && !this.incomplete };
  }

  private step(): void {
    if (++this.steps > this.limits.maxSteps) throw new StepLimitError();
    const frame = this.frames.at(-1);
    if (frame !== undefined && this.steps - frame.startSteps > this.limits.maxSummarySteps) throw new SummaryLimitError();
  }

  private lineOf(node: ts.Node): number {
    return this.file.getLineAndCharacterOfPosition(node.getStart(this.file)).line + 1;
  }

  // ---- Variables and paths ----

  private declare(name: string, value: Value): number {
    const id = ++this.variableCount;
    this.scope.declare(name, id);
    this.state.setVariable(id, storedIn(value, name));
    return id;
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
    for (const declaration of declarations) {
      const { name } = declaration;
      if (name !== undefined) this.functions.set(this.declare(name.text, UNKNOWN), { node: declaration, scope: this.scope, name: name.text, isNested: this.insideFunction });
    }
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
      this.exits?.push(this.exitAt(node.expression));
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
    else if (api.isClassDeclaration(node)) {
      if (node.name !== undefined) this.classes.set(this.declare(node.name.text, UNKNOWN), this.classEntry(node));
      this.classBody(node);
    }
  }

  private jump(target: FlowState[] | undefined): void {
    target?.push(this.state.copy());
    this.state.dead = true;
  }

  private declarations(list: ts.VariableDeclarationList): void {
    const isConst = (list.flags & this.ts.NodeFlags.Const) !== 0;
    for (const { name, initializer } of list.declarations) {
      let value = initializer === undefined ? UNKNOWN : this.evaluate(initializer);
      if (initializer !== undefined && value.taint === undefined) {
        const refinement = refine(this, initializer);
        if (refinement.whenTrue.length + refinement.whenFalse.length > 0) value = { ...value, refinement };
      }
      this.bind(name, value);
      if (isConst && initializer !== undefined && this.ts.isIdentifier(name)) this.register(name.text, initializer);
    }
  }

  /** Remembers a `const` that holds a function, a class or an object literal with methods, so calls can be followed. */
  private register(name: string, initializer: ts.Expression): void {
    const id = this.scope.resolve(name);
    if (id === undefined) return;
    const node = unwrap(this.ts, initializer);
    const fn = this.asFunction(node);
    if (fn !== undefined) {
      this.functions.set(id, { node: fn, scope: this.scope, name, isNested: this.insideFunction });
    } else if (this.ts.isClassExpression(node)) {
      this.classes.set(id, this.classEntry(node));
    } else if (this.ts.isObjectLiteralExpression(node)) {
      const methods = new Map<string, Callable>();
      for (const property of node.properties) {
        const key = property.name !== undefined && (this.ts.isIdentifier(property.name) || this.ts.isStringLiteralLike(property.name)) ? property.name.text : undefined;
        const method = this.ts.isMethodDeclaration(property) ? property : this.ts.isPropertyAssignment(property) ? this.asFunction(property.initializer) : undefined;
        if (key !== undefined && method !== undefined) methods.set(key, { node: method, scope: this.scope, name: `${name}.${key}` });
      }
      if (methods.size > 0) this.objects.set(id, methods);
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
    // While a summary is computed, nested functions are left to the analysis of the file itself.
    if (this.activeRun !== undefined) return;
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

  /**
   * Runs a function body with the given arguments and returns what it can return. With a collector, also records
   * the function's exits and the paths of its parameters, for its summary.
   */
  private callFunction(node: FunctionNode, args: readonly Value[], isRoute = false, collector?: ExitCollector): Value {
    if (node.body === undefined) return UNKNOWN;
    const { body } = node;
    const saved = { scope: this.scope, returns: this.returns, jumps: this.jumps, inside: this.insideFunction, exits: this.exits };
    this.scope = new Scope(saved.scope);
    this.returns = [];
    this.jumps = [];
    this.insideFunction = true;
    this.exits = collector?.exits;
    node.parameters.forEach((parameter, index) => {
      // A value that is known wins over what the parameter's name suggests (`list.map((c) => ...)`).
      const given = args[index] ?? this.parameterValue(parameter, isRoute && index === 0 ? node.parameters.length : 0) ?? UNKNOWN;
      this.bind(parameter.name, parameter.initializer === undefined ? given : join(given, this.evaluate(parameter.initializer)));
    });
    if (collector !== undefined) {
      // A parameter the body assigns no longer stands for the caller's variable, so nothing proven about it holds there.
      collector.paths = node.parameters.map(({ name }) => (this.ts.isIdentifier(name) && !assigns(this.ts, body, name.text) ? `#${this.scope.resolve(name.text) ?? 0}` : undefined));
    }
    if (this.ts.isBlock(body)) {
      this.block(body.statements);
      if (!this.state.dead) this.exits?.push(this.exitAt(undefined));
    } else {
      this.returns.push(this.evaluate(body));
      this.exits?.push(this.exitAt(body));
    }
    const result = joinAll(this.returns);
    this.scope = saved.scope;
    this.returns = saved.returns;
    this.jumps = saved.jumps;
    this.insideFunction = saved.inside;
    this.exits = saved.exits;
    return result;
  }

  /** The exit at a `return` of the summarised function, or at the end of its body when `returned` is `undefined`. */
  private exitAt(returned: ts.Expression | undefined): Exit {
    const node = returned === undefined ? undefined : unwrap(this.ts, returned);
    let literal: boolean | undefined;
    if (node === undefined) literal = false;
    else if (node.kind === this.ts.SyntaxKind.TrueKeyword) literal = true;
    else if (node.kind === this.ts.SyntaxKind.FalseKeyword) literal = false;
    return { state: this.state.copy(), refinement: node === undefined ? NOTHING : refine(this, node), literal };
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

  /** The class entry of a class node, created with the current scope the first time. */
  private classEntry(node: ts.ClassLikeDeclaration): ClassEntry {
    const known = this.classNodes.get(node);
    if (known !== undefined) return known;
    const entry = { node, scope: this.scope };
    this.classNodes.set(node, entry);
    return entry;
  }

  private classBody(node: ts.ClassLikeDeclaration): void {
    this.classEntry(node);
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
    const classId = name === "" ? undefined : this.scope.resolve(name);
    if (classId !== undefined && this.classes.has(classId)) return { classId };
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
    const resolved = this.resolveFunction(callee, undefined);
    const followed = resolved === undefined ? undefined : this.callSummarised(node, resolved, args);
    if (followed !== undefined) return followed;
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
    const resolved = this.resolveFunction(callee, receiver);
    const followed = resolved === undefined ? undefined : this.callSummarised(node, resolved, args);
    if (followed !== undefined) return followed;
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
    const at = this.ts.isPropertyAccessExpression(node) ? node.name : node;
    const position = { key: `${at.getStart(this.file)}`, line: this.lineOf(at) };
    if (taint.param !== undefined) return this.recordSink({ ...position, param: taint.param, sink, use, wrapped: false, chain: [], through: undefined }, statement);
    if (!reachesSql(use, statement)) return false;
    this.report(position, sink, use, taint, taint.calls ?? []);
    return true;
  }

  /**
   * Records in the summary being computed that its marked parameter reaches a SQL call, through `statement`.
   * Returns whether it did.
   */
  private recordSink(sink: SummarySink, statement: Value): boolean {
    const { taint } = statement;
    if (this.activeRun === undefined || taint?.param === undefined || taint.param !== this.activeRun.param) return false;
    const wrapped = sink.wrapped || startsLikeSql(statement.lead) || (sink.use !== "statement" && statement.composed === true);
    const through = taint.through ?? sink.through;
    // The result of an unknown function, without SQL text around it: the same rule as in `reachesSql`.
    if (!wrapped && through !== undefined) return false;
    // One entry per call and parameter, so that a recursive group reaches a fixed point.
    if (this.activeRun.sinks.some((known) => known.key === sink.key && known.wrapped === wrapped)) return true;
    this.activeRun.sinks.push({ ...sink, param: taint.param, wrapped, chain: chainOf(taint.calls ?? [], sink.chain), through });
    return true;
  }

  private report(position: { key: string; line: number }, sink: string, use: SqlInjectionFinding["use"], taint: Taint, chain: readonly CallStep[]): void {
    // Request input seen while a summary is computed is reported by the analysis of the function itself.
    if (this.activeRun !== undefined || this.findings.has(position.key)) return;
    this.findings.set(position.key, {
      line: position.line,
      sink,
      use,
      source: taint.source,
      sourceLine: taint.line,
      via: [...taint.via],
      ...(taint.through === undefined ? {} : { through: taint.through }),
      ...(chain.length === 0 ? {} : { chain: [...chain] }),
    });
  }

  // ---- Functions of the file ----

  /** The function of the file that a call goes to, when it can be told without types. */
  private resolveFunction(callee: ts.Expression, receiver: Value | undefined): Callable | undefined {
    const node = unwrap(this.ts, callee);
    if (this.ts.isIdentifier(node)) {
      const id = this.scope.resolve(node.text);
      return id === undefined ? undefined : this.functions.get(id);
    }
    if (!this.ts.isPropertyAccessExpression(node)) return undefined;
    const method = node.name.text;
    const owner = unwrap(this.ts, node.expression);
    if (this.ts.isIdentifier(owner)) {
      const id = this.scope.resolve(owner.text);
      const objectMethod = id === undefined ? undefined : this.objects.get(id)?.get(method);
      if (objectMethod !== undefined) return objectMethod;
      // `Repository.find()`: a static method.
      const staticOwner = id === undefined ? undefined : this.classes.get(id);
      if (staticOwner !== undefined) return this.classMember(staticOwner, method);
    }
    const owningClass = this.receiverClass(owner, receiver);
    return owningClass === undefined ? undefined : this.classMember(owningClass, method);
  }

  /** The class of the object a method is called on: `this`, an instance made with `new`, or a field of `this`. */
  private receiverClass(owner: ts.Expression, receiver: Value | undefined): ClassEntry | undefined {
    if (owner.kind === this.ts.SyntaxKind.ThisKeyword) return this.enclosingClass(owner);
    if (receiver?.classId !== undefined) return this.classes.get(receiver.classId);
    if (this.ts.isPropertyAccessExpression(owner) && unwrap(this.ts, owner.expression).kind === this.ts.SyntaxKind.ThisKeyword) {
      const enclosing = this.enclosingClass(owner);
      return enclosing === undefined ? undefined : this.fieldClass(enclosing, owner.name.text);
    }
    return undefined;
  }

  /** The class whose `this` a node sees: arrow functions keep it, other functions do not. */
  private enclosingClass(node: ts.Node): ClassEntry | undefined {
    for (let current = node.parent; current !== undefined; current = current.parent) {
      if (this.ts.isClassLike(current)) return this.classNodes.get(current);
      if (this.ts.isFunctionDeclaration(current) || this.ts.isFunctionExpression(current)) return undefined;
    }
    return undefined;
  }

  /** The class of a field: `repo = new Repo()`, `repo: Repo` or a constructor parameter `private repo: Repo`. */
  private fieldClass(owner: ClassEntry, field: string): ClassEntry | undefined {
    const { ts: api } = this;
    const named = (name: ts.Node): boolean => api.isIdentifier(name) && name.text === field;
    let typeName: string | undefined;
    for (const member of owner.node.members) {
      if (api.isPropertyDeclaration(member) && named(member.name)) {
        const initializer = member.initializer === undefined ? undefined : unwrap(api, member.initializer);
        if (initializer !== undefined && api.isNewExpression(initializer) && api.isIdentifier(initializer.expression)) typeName = initializer.expression.text;
        else if (member.type !== undefined && api.isTypeReferenceNode(member.type)) typeName = member.type.typeName.getText(this.file);
      } else if (api.isConstructorDeclaration(member)) {
        const parameter = member.parameters.find((candidate) => named(candidate.name) && api.isParameterPropertyDeclaration(candidate, member));
        if (parameter?.type !== undefined && api.isTypeReferenceNode(parameter.type)) typeName = parameter.type.typeName.getText(this.file);
      }
    }
    const id = typeName === undefined ? undefined : owner.scope.resolve(typeName);
    return id === undefined ? undefined : this.classes.get(id);
  }

  /** A method of a class, or of the classes it extends in the same file. */
  private classMember(owner: ClassEntry, method: string): Callable | undefined {
    const { ts: api } = this;
    let current: ClassEntry | undefined = owner;
    for (let depth = 0; current !== undefined && depth < MAX_BASE_CLASSES; depth++) {
      const className = current.node.name?.text ?? "class";
      for (const member of current.node.members) {
        if (member.name === undefined || !api.isIdentifier(member.name) || member.name.text !== method) continue;
        const fn = api.isMethodDeclaration(member) ? member : api.isPropertyDeclaration(member) ? this.asFunction(member.initializer) : undefined;
        if (fn?.body !== undefined) return { node: fn, scope: current.scope, name: `${className}.${method}` };
      }
      const base: ts.Expression | undefined = current.node.heritageClauses?.find((clause) => clause.token === api.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
      const baseId: number | undefined = base !== undefined && api.isIdentifier(base) ? current.scope.resolve(base.text) : undefined;
      current = baseId === undefined ? undefined : this.classes.get(baseId);
    }
    return undefined;
  }

  /**
   * A call to a function of the file, followed through its summary. Returns `undefined` when the function could not
   * be summarised, so the call is treated like any unknown one.
   */
  private callSummarised(node: ts.CallExpression, fn: Callable, args: readonly Value[]): Value | undefined {
    // Without request input in the arguments, a function that cannot read the request itself changes nothing.
    if (fn.isNested !== true && args.every((arg) => anyTaint(arg) === undefined)) return undefined;
    const summary = this.summaryOf(fn);
    if (summary === undefined) return undefined;
    const step: CallStep = { name: fn.name, line: this.lineOf(node) };
    for (const sink of summary.sinks) this.passToSink(sink, args[sink.param], step);
    const argument = (param: number): Taint | undefined => anyTaint(args[param] ?? UNKNOWN);
    this.state.apply(this.argumentProofs(summary.sanitizes, node, argument, step));
    // What it returns, with each parameter's marker replaced by the caller's argument.
    return joinAll(summary.returns.map((value) => substitute(value, argument, step)));
  }

  /** What a function proved about its parameters, as proofs about the caller's arguments that are plain paths. */
  private argumentProofs(proofs: readonly ParameterProof[], node: ts.CallExpression, argument: (param: number) => Taint | undefined, step: CallStep): Proof[] {
    if (node.arguments.some((arg) => this.ts.isSpreadElement(arg))) return [];
    return proofs.flatMap(({ param, suffix, value }) => {
      const given = node.arguments[param];
      const path = given === undefined ? undefined : this.pathOf(given);
      return path === undefined ? [] : [{ path: `${path}${suffix}`, value: substitute(value, argument, step) }];
    });
  }

  /** `if (!isColumn(col)) return;`: what a function of the file proves about its arguments when it returns true or false. */
  callRefinement(node: ts.CallExpression): Refinement | undefined {
    const callee = unwrap(this.ts, node.expression);
    const owner = this.ts.isPropertyAccessExpression(callee) ? unwrap(this.ts, callee.expression) : undefined;
    const receiver = owner !== undefined && this.ts.isIdentifier(owner) ? this.read(owner) : undefined;
    const fn = this.resolveFunction(callee, receiver);
    if (fn === undefined) return undefined;
    // Only paths are read here, which has no effect on the state.
    const argument = (param: number): Taint | undefined => {
      const given = node.arguments[param];
      return given === undefined || this.pathOf(given) === undefined ? undefined : anyTaint(this.evaluate(given));
    };
    // A proof about an argument that is not request input changes nothing.
    if (!node.arguments.some((_given, param) => argument(param) !== undefined)) return undefined;
    const summary = this.summaryOf(fn);
    if (summary === undefined) return undefined;
    const step: CallStep = { name: fn.name, line: this.lineOf(node) };
    return { whenTrue: this.argumentProofs(summary.whenTrue, node, argument, step), whenFalse: this.argumentProofs(summary.whenFalse, node, argument, step) };
  }

  /** The argument of a call reaches a SQL call inside the function: report it, or record it in the current summary. */
  private passToSink(sink: SummarySink, argument: Value | undefined, step: CallStep): void {
    const taint = argument === undefined ? undefined : anyTaint(argument);
    if (argument === undefined || taint === undefined) return;
    const chained = { ...taint, calls: chainOf(taint.calls ?? [], [step]) };
    if (taint.param !== undefined) {
      this.recordSink(sink, { ...argument, taint: chained });
      return;
    }
    const through = taint.through ?? sink.through;
    if (!sink.wrapped && !reachesSql(sink.use, { ...argument, taint: { ...taint, through } })) return;
    this.report(sink, sink.sink, sink.use, { ...taint, through }, chainOf(chained.calls, sink.chain));
  }

  // ---- Summaries ----

  /**
   * The summary of a function of the file, computed the first time it is needed. A call back into a function whose
   * summary is being computed uses what is known so far, and the function is run again until its summary stops
   * changing (at most `maxRounds` times; after that the file counts as not analysed completely).
   *
   * @returns The summary, or `undefined` when it could not be computed within the budget
   */
  private summaryOf(fn: Callable): FunctionSummary | undefined {
    const { node } = fn;
    const done = this.summaries.get(node);
    if (done !== undefined) return done ?? undefined;
    const top = this.frames.at(-1);
    const index = this.frames.findIndex((frame) => frame.node === node);
    const unfinished = this.frames[index];
    if (unfinished !== undefined && top !== undefined) {
      unfinished.isHead = true;
      top.low = Math.min(top.low, index);
      return unfinished.approx;
    }
    const pending = this.tentative.get(node);
    if (pending !== undefined) {
      if (top !== undefined) top.low = Math.min(top.low, pending.low);
      return pending.summary;
    }
    if (this.frames.length >= this.limits.maxDepth) {
      this.incomplete = true;
      return undefined;
    }
    const own = this.frames.length;
    const started = this.steps;
    const frame: SummaryFrame = { node, approx: EMPTY_SUMMARY, low: own, isHead: false, startSteps: this.steps };
    this.frames.push(frame);
    let summary: FunctionSummary | undefined;
    try {
      summary = this.settle(fn, frame, own);
    } catch (error) {
      if (!(error instanceof SummaryLimitError)) throw error;
      this.incomplete = true;
    } finally {
      this.frames.pop();
      // The budget of a summary counts its own work: the steps spent on this one are not charged to its caller.
      const caller = this.frames.at(-1);
      if (caller !== undefined) caller.startSteps += this.steps - started;
    }
    if (summary === undefined) {
      this.summaries.set(node, null);
      return undefined;
    }
    const parent = this.frames.at(-1);
    if (frame.low < own) {
      this.tentative.set(node, { summary, low: frame.low });
      if (parent !== undefined) parent.low = Math.min(parent.low, frame.low);
    } else {
      this.summaries.set(node, summary);
      // The summaries that waited for this one used its final value.
      for (const [waiting, entry] of this.tentative) {
        if (entry.low < own) continue;
        this.summaries.set(waiting, entry.summary);
        this.tentative.delete(waiting);
      }
    }
    return summary;
  }

  /** Runs a function until its summary no longer changes. */
  private settle(fn: Callable, frame: SummaryFrame, own: number): FunctionSummary {
    for (let round = 1; ; round++) {
      frame.isHead = false;
      frame.startSteps = this.steps;
      const summary = this.computeSummary(fn);
      if (!frame.isHead || fingerprint(summary) === fingerprint(frame.approx)) return summary;
      if (round >= this.limits.maxRounds) {
        this.incomplete = true;
        return summary;
      }
      frame.approx = summary;
      for (const [waiting, entry] of this.tentative) if (entry.low >= own) this.tentative.delete(waiting);
    }
  }

  /** Runs the body once per parameter, with the marker on that parameter only, and joins what the runs found. */
  private computeSummary(fn: Callable): FunctionSummary {
    const count = Math.min(fn.node.parameters.length, this.limits.maxParameters);
    if (count === 0) return this.summaryRun(fn, undefined);
    return mergeSummaries(Array.from({ length: count }, (_unused, param) => this.summaryRun(fn, param)));
  }

  /** One run of a function body for its summary. Everything the run changes is put back afterwards. */
  private summaryRun(fn: Callable, param: number | undefined): FunctionSummary {
    const saved = { state: this.state, scope: this.scope, returns: this.returns, jumps: this.jumps, inside: this.insideFunction, run: this.activeRun, exits: this.exits };
    try {
      this.scope = fn.scope;
      this.state = this.state.copy();
      this.state.dead = false;
      const run: SummaryRun = { param, sinks: [] };
      this.activeRun = run;
      // The other parameters keep the role their name or decorator gives them (a database handle), but not request input.
      const args = fn.node.parameters.map((parameter, index): Value => (index === param ? { taint: markerTaint(index) } : { ...(this.parameterValue(parameter, 0) ?? UNKNOWN), taint: undefined }));
      const collector: ExitCollector = { exits: [], paths: [] };
      const returned = this.callFunction(fn.node, args, false, collector);
      const root = param === undefined ? undefined : collector.paths[param];
      return { ...EMPTY_SUMMARY, sinks: run.sinks, returns: [clampValue(returned)], ...(param === undefined || root === undefined ? {} : exitProofs(param, root, collector.exits)) };
    } finally {
      this.state = saved.state;
      this.scope = saved.scope;
      this.returns = saved.returns;
      this.jumps = saved.jumps;
      this.insideFunction = saved.inside;
      this.activeRun = saved.run;
      this.exits = saved.exits;
    }
  }
}

/**
 * What holds about parameter `param` (whose path is `root`) when the function returns normally, when it returns a true
 * value and when it returns a false one: the paths proven safe on every such exit.
 */
function exitProofs(param: number, root: string, exits: readonly Exit[]): Pick<FunctionSummary, "sanitizes" | "whenTrue" | "whenFalse"> {
  const at = (exit: Exit, returned: readonly Proof[]): ParameterProof[] => {
    const proven = exit.state.provenWithin(root);
    for (const { path, value } of returned) {
      if (path === root || path.startsWith(`${root}.`)) proven.set(path.slice(root.length), value);
    }
    return [...proven].map(([suffix, value]) => ({ param, suffix, value }));
  };
  return {
    sanitizes: intersectProofs(exits.map((exit) => at(exit, []))),
    whenTrue: intersectProofs(exits.filter((exit) => exit.literal !== false).map((exit) => at(exit, exit.refinement.whenTrue))),
    whenFalse: intersectProofs(exits.filter((exit) => exit.literal !== true).map((exit) => at(exit, exit.refinement.whenFalse))),
  };
}

/** Whether a function body assigns a variable of this name (`name = ...`, `name += ...`, `name++`, `[name] = ...`). */
function assigns(api: typeof ts, body: ts.Node, name: string): boolean {
  const isTarget = (target: ts.Expression): boolean => {
    const node = unwrap(api, target);
    if (api.isIdentifier(node)) return node.text === name;
    if (api.isArrayLiteralExpression(node)) return node.elements.some((element) => isTarget(api.isSpreadElement(element) ? element.expression : element));
    if (!api.isObjectLiteralExpression(node)) return false;
    return node.properties.some((property) => (api.isShorthandPropertyAssignment(property) ? property.name.text === name : api.isPropertyAssignment(property) && isTarget(property.initializer)));
  };
  const visit = (node: ts.Node): boolean => {
    if (api.isBinaryExpression(node) && node.operatorToken.kind >= api.SyntaxKind.FirstAssignment && node.operatorToken.kind <= api.SyntaxKind.LastAssignment && isTarget(node.left)) return true;
    const isStep = (api.isPrefixUnaryExpression(node) || api.isPostfixUnaryExpression(node)) && (node.operator === api.SyntaxKind.PlusPlusToken || node.operator === api.SyntaxKind.MinusMinusToken);
    if (isStep && isTarget(node.operand)) return true;
    return api.forEachChild(node, visit) ?? false;
  };
  return visit(body);
}

/**
 * Whether a statement whose text request input decides is SQL injection at a call of the given use.
 *
 * @param use - How the call uses its argument
 * @param statement - The argument
 */
function reachesSql(use: SqlInjectionFinding["use"], statement: Value): boolean {
  const { taint } = statement;
  if (taint === undefined) return false;
  const isSql = startsLikeSql(statement.lead);
  if (use === "statement" && !isSql) return false;
  // What an unknown function returned may be a finished, parameterized query: without SQL text there is no evidence.
  return use === "statement" || isSql || taint.through === undefined || statement.composed === true;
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
 * @param limits - Bounds on the work done for the file; the defaults suit the guard, tests lower them
 * @returns The findings in line order, and whether the whole file was analysed
 */
export function analyzeSqlInjection(compiler: TypeScriptCompiler, content: string, fileName: string, limits: Partial<AnalysisLimits> = {}): SqlInjectionAnalysis {
  if (!isWorthAnalysing(content)) return { findings: [], complete: true };
  const source = compiler.createSourceFile(fileName, content, compiler.ScriptTarget.Latest, true);
  return new FileAnalysis(compiler, source, { ...DEFAULT_LIMITS, ...limits }).run();
}
