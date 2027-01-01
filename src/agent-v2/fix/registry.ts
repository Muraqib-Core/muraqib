import { EnginesNodeFixer } from "./fixers/engines-node.js";
import { TsconfigFlagFixer } from "./fixers/tsconfig-flag.js";
import { EnvExampleFixer } from "./fixers/env-example.js";
import { EnvGitignoreFixer } from "./fixers/env-gitignore.js";
import { AsyncEffectFixer } from "./fixers/async-effect.js";
import { DeprecatedBufferFixer } from "./fixers/deprecated-buffer.js";
import { FloatingPromiseFixer } from "./fixers/floating-promise.js";
import { SecretsToEnvFixer } from "./fixers/secrets-to-env.js";
import type { AgentIssue } from "../../agent/types.js";
import type { FixClass } from "../types.js";
import type { Fixer } from "./types.js";

/** Fixers used by `muraqib-agent fix`. Each fixer module adds itself here. */
export const DEFAULT_FIXERS: readonly Fixer[] = [new FloatingPromiseFixer(), new SecretsToEnvFixer(), new EnvExampleFixer(), new EnvGitignoreFixer(), new EnginesNodeFixer(), new TsconfigFlagFixer(), new DeprecatedBufferFixer(), new AsyncEffectFixer()];

/**
 * The fix class of an issue: the class of the first fixer that handles it, `manual` when none does.
 * This is how the planner decides what is auto-fixable, so a fixer added to the registry is
 * planned for without touching the planner.
 */
export function fixClassFor(issue: AgentIssue, fixers: readonly Fixer[] = DEFAULT_FIXERS): FixClass {
  return fixers.find((fixer) => fixer.handles(issue))?.fixClass ?? "manual";
}

/**
 * Why an issue that a fixer handles cannot be fixed in this project, or `undefined`. Asks the fixer that handles it
 * (see {@link Fixer.screen}); an issue nobody handles has no reason to give.
 */
export function manualReasonFor(issue: AgentIssue, projectRoot: string, fixers: readonly Fixer[] = DEFAULT_FIXERS, originalRoot?: string): string | undefined {
  return fixers.find((fixer) => fixer.handles(issue))?.screen?.(issue, projectRoot, originalRoot);
}
