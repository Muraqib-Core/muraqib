import type { ConsoleMethod } from "./console-rule.js";
import type { AgentIssue } from "../../agent/types.js";
import type { FixClass, PlanStep } from "../types.js";

/**
 * Classes of fixes the planner never assigns: `secret-ignore` (made by `--offer-ignore-secret`: it hides a finding and repairs
 * nothing) and `ai-annotation` (made by `--ai-fix`: a flag flip plus type annotations written by a model).
 */
export type ProposedFixClass = FixClass | "secret-ignore" | "ai-annotation";

/** Full new content of one file. `file` is project-relative with `/` separators; a missing file is created. */
export interface FileEdit {
  file: string;
  content: string;
}

/** One repair a fixer wants to make, with everything needed to verify, patch and explain it. */
export interface ProposedFix {
  /** Stable across rounds: `fixClass|title`. */
  id: string;
  fixClass: ProposedFixClass;
  title: string;
  /** Plan-step issue ids (`PlanStep.issueId`) this fix is meant to make disappear. */
  resolves: string[];
  edits: FileEdit[];
  /** Shown to the user next to the fix (for example "rotate this credential"). Never contains a secret value. */
  warnings: string[];
  /**
   * True when the edits remove a secret literal. The removed text would appear in a diff, so these
   * fixes are never written to the patch file; they are only applied by the `apply` mode.
   */
  removesSecret: boolean;
  /**
   * Set when the edit can only be judged by the compiler: the fix is kept only if `command` prints no more
   * `error TS` lines on the fixed copy than on the unchanged one. `label` names what is being enabled in the message
   * ("enabling noImplicitAny adds 3 errors"). The session runs it with the same copy-and-link machinery as `--verify-cmd`.
   */
  typeCheck?: { command: string; label: string };
}

/** One answer the user can give to a {@link FixDecision}. */
export interface FixOption {
  key: string;
  label: string;
}

/** The fixer will not guess: the user must pick one option (`--choose <issueId>=<key>`). */
export interface FixDecision {
  issueId: string;
  question: string;
  options: FixOption[];
}

/** What a fixer returns per plan step: a fix, a question for the user, or a skip with a reason. */
export type FixerResult =
  | { kind: "fix"; fix: ProposedFix }
  | { kind: "decision"; decision: FixDecision }
  | { kind: "skip"; issueId: string; reason: string };

/** Read-only information a fixer receives alongside the plan steps. */
export interface FixContext {
  projectRoot: string;
  /** The real project when `projectRoot` is a temp copy (the copy has no `.git`); used for git-history checks. */
  originalRoot?: string;
  /** User choices for decisions, keyed by issue id. */
  choices: ReadonlyMap<string, string>;
  /** Which console method the project's lint allows in a file (see `console-rule.ts`). Absent: lint is not consulted. */
  consoleMethod?: ((file: string) => ConsoleMethod) | undefined;
}

/** A repair strategy for one fix class. Pure: it reads the project and returns proposals, it never writes. */
export interface Fixer {
  readonly fixClass: FixClass;
  /**
   * True when this fixer is the one that repairs `issue`. The planner asks the registered fixers,
   * in order, and the first one that says yes sets the issue's fix class (none: `manual`).
   * Must depend only on the issue's module and code, never on the project.
   */
  handles(issue: AgentIssue): boolean;
  /**
   * Optional second look at an issue this fixer handles, once the project is known: a reason when this particular
   * issue cannot be repaired (its code is handled, its shape is not). The planner then reports the step as `manual`
   * and shows the reason, instead of promising a fix that `propose` would skip. Must return the reason `propose`
   * would give, and `undefined` when it cannot tell (an unreadable file).
   * `originalRoot` is the real project when `projectRoot` is a temporary copy, which has no `.git`: a decision that
   * depends on git history or tracking must be made there.
   */
  screen?(issue: AgentIssue, projectRoot: string, originalRoot?: string): string | undefined;
  /**
   * Reads the project and proposes repairs; never writes.
   *
   * @param steps - Plan steps of this fixer's class
   * @param context - Project root and user choices
   * @returns One result per step
   */
  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[];
}

/** `propose` writes a patch only; `apply` edits files on a new git branch after approval. */
export type FixMode = "propose" | "apply";

/** What `--ai-fix` did in a run, always reported: a request that sent nothing or failed is never shown as a success. */
export interface AiRunInfo {
  /** `--ai-fix --dry-run`: the payload was only printed. */
  dryRun: boolean;
  /** True once a request was made to the model. */
  sent: boolean;
  /** The model that answered. */
  model?: string;
  /** Errors the rejected flag flip would add. */
  errorsFound: number;
  /** Errors whose snippet was put in the request. */
  snippetsSent: number;
  /** Line edits the model proposed that passed the guardrails. */
  patchesProposed: number;
  /** Edits left out, each with the reason (a guardrail, a patch that did not fix its error). */
  discarded: string[];
  /** Plain-language facts for the report (model fallback used, nothing to do, ...). */
  notes: string[];
  /** Why nothing was done, when a precondition or the request failed. Set means "not a success". */
  failure?: string;
  /** Dry run only: exactly what would be sent. */
  payload?: string;
}

/** The AI step's answer: what happened, and the one fix to verify (flip plus annotations) when there is one. */
export interface AiProposal {
  info: AiRunInfo;
  fix?: ProposedFix;
}

/** The injected AI step of a session (the CLI builds it; tests pass a fake). Called once per rejected flag flip. */
export interface AiFixHook {
  /** Commands that must pass before and after the patch (the project's tests); never empty. */
  testCommands: string[];
  /**
   * Proposes annotations for the errors `flip` would add.
   *
   * @param workRoot - The working tree
   * @param flip - The rejected fix that enables the flag
   * @param checker - Runs the compiler on copies of the tree
   */
  propose(workRoot: string, flip: ProposedFix, checker: import("./command-check.js").CommandChecker): Promise<AiProposal>;
}
