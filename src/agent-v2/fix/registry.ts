import { EnvExampleFixer } from "./fixers/env-example.js";
import { FloatingPromiseFixer } from "./fixers/floating-promise.js";
import { SecretsToEnvFixer } from "./fixers/secrets-to-env.js";
import type { AgentIssue } from "../../agent/types.js";
import type { FixClass } from "../types.js";
import type { Fixer } from "./types.js";

/** Fixers used by `muraqib-agent fix`. Each fixer module adds itself here. */
export const DEFAULT_FIXERS: readonly Fixer[] = [new FloatingPromiseFixer(), new SecretsToEnvFixer(), new EnvExampleFixer()];

/**
 * The fix class of an issue: the class of the first fixer that handles it, `manual` when none does.
 * This is how the planner decides what is auto-fixable, so a fixer added to the registry is
 * planned for without touching the planner.
 */
export function fixClassFor(issue: AgentIssue, fixers: readonly Fixer[] = DEFAULT_FIXERS): FixClass {
  return fixers.find((fixer) => fixer.handles(issue))?.fixClass ?? "manual";
}
