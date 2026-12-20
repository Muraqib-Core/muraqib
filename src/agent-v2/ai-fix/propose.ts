import { resolveApiKey } from "../../ai/advisor.js";
import { noticeBeforeAiFixSend } from "../../ai/gemini-client.js";
import { MissingOptionalDependencyError } from "../../utils/optional-dependency.js";
import { withModelFallback } from "../../ai/model-config.js";
import { ModelNotFoundError, ModelRequestError } from "../../ai/model-errors.js";
import { createGeminiTextGenerator, describeGeminiError, type TextGenerator } from "../explain/gemini.js";
import type { CommandChecker } from "../fix/command-check.js";
import type { AiFixHook, AiProposal, AiRunInfo, FileEdit, ProposedFix } from "../fix/types.js";
import { parseEdits } from "./edits.js";
import { buildPayload } from "./payload.js";
import { errorKey, parseTscErrors } from "./tsc-errors.js";

/** Makes the generator for one model name. Tests pass a fake; the CLI passes the real Gemini one. */
export type GeneratorFactory = (apiKey: string, model: string) => Promise<TextGenerator>;

/** Inputs of {@link createAiFixHook}. */
export interface AiFixHookOptions {
  testCommands: string[];
  /** `--ai-fix --dry-run`: print the exact request, send nothing, do not even look for a key. */
  dryRun: boolean;
  factory?: GeneratorFactory | undefined;
  /** Environment to read the key and `MURAQIB_AI_MODEL` (or `MURAQIB_AGENT_MODEL`) from (default `process.env`). */
  env?: NodeJS.ProcessEnv | undefined;
  /** Called with the notice text instead of printing, for tests. */
  notice?: ((what: string) => void) | undefined;
}

function blank(dryRun: boolean): AiRunInfo {
  return { dryRun, sent: false, errorsFound: 0, snippetsSent: 0, patchesProposed: 0, discarded: [], notes: [] };
}

/** Asks each candidate model in turn (the shared list in `src/ai/model-config.ts`); only a 404 moves on, and which model answered is reported. */
async function askModels(request: { system: string; prompt: string }, apiKey: string, factory: GeneratorFactory, env: NodeJS.ProcessEnv, info: AiRunInfo): Promise<string | undefined> {
  try {
    const outcome = await withModelFallback(async (model) => (await factory(apiKey, model)).generate(request), { env, apiKey });
    info.model = outcome.model;
    if (outcome.skipped.length > 0) info.notes.push(`${outcome.skipped.join(", ")} answered 404 (model not found); used ${outcome.model} instead${outcome.discovered ? " (found in your key's live model list)" : ""}`);
    return outcome.value;
  } catch (error) {
    if (error instanceof ModelNotFoundError) {
      info.failure = error.message;
    } else {
      const cause = error instanceof ModelRequestError ? error.cause : error;
      info.failure = cause instanceof MissingOptionalDependencyError ? cause.message : describeGeminiError(cause);
    }
    return undefined;
  }
}

function mergeEdits(flip: ProposedFix, annotations: readonly FileEdit[]): FileEdit[] {
  const byFile = new Map(flip.edits.map((e) => [e.file, e]));
  for (const edit of annotations) byFile.set(edit.file, edit);
  return [...byFile.values()];
}

async function defaultFactory(apiKey: string, model: string): Promise<TextGenerator> {
  return createGeminiTextGenerator(apiKey, model);
}

/**
 * The AI step of `--ai-fix`. Called by the session for a flag flip that the compiler rejected. It measures the errors the
 * flip adds, builds the request (see {@link buildPayload}), and, unless it is a dry run, asks Gemini for annotations.
 * The returned fix is the flip plus the annotations as ONE unit; the session then verifies it (audit, compiler error count
 * no higher than before, the project's tests) and only keeps it when everything passes. Nothing here writes to the project.
 *
 * @param options - Test commands, dry-run switch and injectable parts
 * @returns The hook the session calls
 */
export function createAiFixHook(options: AiFixHookOptions): AiFixHook {
  const env = options.env ?? process.env;
  /** `run` verifies, may verify again after a question, then applies: one answer is reused, so the code is sent once. */
  const answers = new Map<string, AiProposal>();
  return {
    testCommands: options.testCommands,
    async propose(workRoot: string, flip: ProposedFix, checker: CommandChecker): Promise<AiProposal> {
      const key = `${flip.id}|${JSON.stringify(flip.edits)}`;
      const earlier = answers.get(key);
      if (earlier !== undefined) return { ...earlier, info: { ...earlier.info, sent: false, discarded: [...earlier.info.discarded], notes: [...earlier.info.notes, "the answer of the first request was reused: nothing was sent again"] } };
      const made = await ask(workRoot, flip, checker);
      if (made.info.failure === undefined) answers.set(key, made);
      return made;
    },
  };

  async function ask(workRoot: string, flip: ProposedFix, checker: CommandChecker): Promise<AiProposal> {
    {
      const info = blank(options.dryRun);
      const command = flip.typeCheck?.command;
      if (command === undefined) return { info: { ...info, failure: "the flag change has no compiler command" } };
      const before = await checker.measureErrors(workRoot, [], command);
      const after = await checker.measureErrors(workRoot, flip.edits, command);
      if (!before.ok || !after.ok) return { info: { ...info, failure: before.ok ? (after as { reason: string }).reason : before.reason } };
      const known = new Set(parseTscErrors(before.lines).map(errorKey));
      const added = parseTscErrors(after.lines).filter((e) => !known.has(errorKey(e)));
      info.errorsFound = added.length;
      const payload = buildPayload(workRoot, added);
      if (!payload.ok) return { info: { ...info, failure: payload.reason } };
      info.snippetsSent = payload.spots.length;
      const what = `${payload.spots.length} code snippet${payload.spots.length === 1 ? "" : "s"} from ${payload.files.join(", ")}`;
      if (options.dryRun) return { info: { ...info, payload: `SYSTEM:\n${payload.system}\n\nPROMPT:\n${payload.prompt}`, notes: [`dry run: this is exactly what would be sent (${what}); nothing was sent`] } };
      const apiKey = resolveApiKey();
      if (apiKey === undefined) return { info: { ...info, failure: "no Gemini API key: set GEMINI_API_KEY (nothing was sent)" } };
      (options.notice ?? noticeBeforeAiFixSend)(what);
      info.sent = true;
      const reply = await askModels({ system: payload.system, prompt: payload.prompt }, apiKey, options.factory ?? defaultFactory, env, info);
      if (reply === undefined) return { info };
      const parsed = parseEdits(reply, payload.spots, workRoot);
      info.patchesProposed = parsed.accepted;
      info.discarded.push(...parsed.discarded);
      if (parsed.edits.length === 0) return { info: { ...info, failure: "the model returned no usable edit" } };
      const fix: ProposedFix = {
        id: `ai-annotation|${flip.title}`,
        fixClass: "ai-annotation",
        title: `${flip.title} (with ${parsed.accepted} AI-written type annotation${parsed.accepted === 1 ? "" : "s"})`,
        resolves: flip.resolves,
        edits: mergeEdits(flip, parsed.edits),
        warnings: [`${parsed.accepted} line${parsed.accepted === 1 ? " was" : "s were"} written by ${info.model ?? "a model"}: read them before you commit`],
        removesSecret: false,
        ...(flip.typeCheck === undefined ? {} : { typeCheck: flip.typeCheck }),
      };
      return { info, fix };
    }
  }
}
