/**
 * Function summaries: what a function declared in the analysed file does with each of its parameters, so that a call
 * to it can be followed without analysing its body again at every call.
 *
 * A summary is computed once per function, by running its body with a marker taint on one parameter at a time
 * ({@link markerTaint}). It records the SQL calls each parameter reaches without a check that makes it safe, the paths
 * of each parameter that are proven safe when the function returns normally, what is proven when it returns true or
 * false, and what it returns.
 */
import type { SinkUse } from "./catalog.js";
import { anyTaint, join, startsLikeSql, type Taint, type Value } from "./values.js";

/** One call on the way from the request to the SQL call: the function's name and the line of the call. */
export interface CallStep {
  readonly name: string;
  readonly line: number;
}

/** A SQL call that one parameter reaches without a check that makes it safe. */
export interface SummarySink {
  readonly param: number;
  /** Position of the SQL call in the file: findings of the same call share it. */
  readonly key: string;
  /** 1-based line of the SQL call. */
  readonly line: number;
  readonly sink: string;
  readonly use: SinkUse;
  /** Whether the function put the parameter into SQL text itself; otherwise the caller's value decides. */
  readonly wrapped: boolean;
  /** Calls inside the function on the way to the SQL call. */
  readonly chain: readonly CallStep[];
  /** A function on the way that was not followed. */
  readonly through?: string | undefined;
}

/** A path inside a parameter (`""` for the parameter itself, `.sort` for a property) and what is known about it. */
export interface ParameterProof {
  readonly param: number;
  readonly suffix: string;
  readonly value: Value;
}

/** What one function does with its parameters. */
export interface FunctionSummary {
  readonly sinks: readonly SummarySink[];
  /** Paths proven safe on every normal return (`assertColumn(col)` that throws on a value it does not allow). */
  readonly sanitizes: readonly ParameterProof[];
  /** Paths proven safe when the function returns a true value, and when it returns a false one. */
  readonly whenTrue: readonly ParameterProof[];
  readonly whenFalse: readonly ParameterProof[];
  /** What the function returns, one value per run: parameter `i`'s marker stands for the caller's argument. */
  readonly returns: readonly Value[];
}

/** The summary of a function that does nothing that matters: the start of a fixed-point computation. */
export const EMPTY_SUMMARY: FunctionSummary = { sinks: [], sanitizes: [], whenTrue: [], whenFalse: [], returns: [] };

/** Bounds that keep one file from taking unbounded time. */
export interface AnalysisLimits {
  /** Expressions and statements visited in the whole file. */
  readonly maxSteps: number;
  /** Expressions and statements visited while computing one summary. */
  readonly maxSummarySteps: number;
  /** Summaries being computed at the same time (calls nested inside calls). */
  readonly maxDepth: number;
  /** Rounds of a recursive group of functions before its summaries count as not settled. */
  readonly maxRounds: number;
  /** Parameters of one function that are followed. */
  readonly maxParameters: number;
}

/** The limits used by the guard. Hand-written files stay far below them. */
export const DEFAULT_LIMITS: AnalysisLimits = { maxSteps: 400_000, maxSummarySteps: 100_000, maxDepth: 20, maxRounds: 3, maxParameters: 8 };

/**
 * A returned value with one level of arrays and objects: what is inside keeps its taint and how its text starts,
 * but not its own elements or properties. A recursive function that wraps its own result
 * (`{ elements: replace(value.elements) }`) then reaches a fixed point within the rounds allowed.
 */
export function clampValue(value: Value, isInner = false): Value {
  if (isInner) {
    const { lead, exact, composed, quote, safeIn, kind } = value;
    return { taint: anyTaint(value), lead, exact, composed, quote, safeIn, kind };
  }
  const props = value.props === undefined ? undefined : new Map([...value.props].map(([name, inner]) => [name, clampValue(inner, true)] as const));
  return { ...value, elements: value.elements === undefined ? undefined : clampValue(value.elements, true), props, refinement: undefined };
}

/** The taint that stands for parameter `param` while a summary is computed. It never reaches a finding. */
export function markerTaint(param: number): Taint {
  return { source: "", line: 0, via: [], param };
}

/**
 * Replaces the parameter markers in a value with what the caller passed: the taint of each argument after `step`, or
 * nothing when that argument is not request input. Other taints are kept.
 */
export function substitute(value: Value, argument: (param: number) => Taint | undefined, step: CallStep): Value {
  const replace = (inner: Value): Value => substitute(inner, argument, step);
  const own = value.taint;
  let replaced: Taint | undefined;
  if (own?.param !== undefined) {
    const given = argument(own.param);
    replaced = given === undefined ? undefined : { ...given, calls: chainOf(given.calls ?? [], [step], own.calls ?? []), through: given.through ?? own.through };
  } else if (own !== undefined) {
    // Request input the function read itself.
    replaced = { ...own, calls: chainOf(own.calls ?? [], [step]) };
  }
  const props = value.props === undefined ? undefined : new Map([...value.props].map(([name, inner]) => [name, replace(inner)] as const));
  return { ...value, taint: replaced, elements: value.elements === undefined ? undefined : replace(value.elements), props, refinement: undefined };
}

/** Joins parts of a call chain. A step already in it (a recursive call seen again) is not repeated. */
export function chainOf(...parts: ReadonlyArray<readonly CallStep[]>): CallStep[] {
  const chain: CallStep[] = [];
  for (const step of parts.flat()) if (!chain.some((known) => known.name === step.name && known.line === step.line)) chain.push(step);
  return chain;
}

/** The proofs that hold on every one of several exits: a path stays when each exit proves it. */
export function intersectProofs(exits: ReadonlyArray<readonly ParameterProof[]>): ParameterProof[] {
  const [first, ...rest] = exits;
  if (first === undefined) return [];
  return first.flatMap((proof) => {
    let { value } = proof;
    for (const other of rest) {
      const match = other.find((candidate) => candidate.param === proof.param && candidate.suffix === proof.suffix);
      if (match === undefined) return [];
      value = join(value, match.value);
    }
    return [{ ...proof, value }];
  });
}

/** Joins the summaries of several runs of one function (one run per parameter). */
export function mergeSummaries(parts: readonly FunctionSummary[]): FunctionSummary {
  return {
    sinks: parts.flatMap((part) => part.sinks),
    sanitizes: parts.flatMap((part) => part.sanitizes),
    whenTrue: parts.flatMap((part) => part.whenTrue),
    whenFalse: parts.flatMap((part) => part.whenFalse),
    returns: parts.flatMap((part) => part.returns),
  };
}

/**
 * A short text of what matters for SQL in a value, to tell whether a summary changed between two rounds. The text
 * itself is left out (a recursive function can make it longer every round); whether it starts like SQL and the quote
 * left open are kept.
 */
function valueShape(value: Value | undefined, depth = 0): string {
  if (value === undefined || depth > 1) return "";
  const taint = value.taint === undefined ? "" : value.taint.param === undefined ? "T" : `P${value.taint.param}`;
  return `${taint}|${startsLikeSql(value.lead) ? "S" : ""}|${value.quote ?? ""}|${value.composed === true ? 1 : 0}|${value.safeIn ?? ""}|${value.kind ?? ""}|[${valueShape(value.elements, depth + 1)}]{${[...(value.props ?? [])].map(([name, inner]) => `${name}:${valueShape(inner, depth + 1)}`).join(",")}}`;
}

/** A text that is equal for two summaries that say the same thing. */
export function fingerprint(summary: FunctionSummary): string {
  const proofs = (list: readonly ParameterProof[]): string => list.map((proof) => `${proof.param}${proof.suffix}=${valueShape(proof.value)}`).sort().join(";");
  return [
    summary.sinks.map((sink) => `${sink.param}@${sink.key}:${sink.wrapped ? 1 : 0}`).sort().join(";"),
    proofs(summary.sanitizes),
    proofs(summary.whenTrue),
    proofs(summary.whenFalse),
    summary.returns.map((value) => valueShape(value)).join(";"),
  ].join("#");
}
