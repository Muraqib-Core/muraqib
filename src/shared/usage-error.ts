/**
 * Usage errors of the `muraqib` CLI: an unknown command or option.
 *
 * They exit with {@link EXIT_USAGE}, the same code `muraqib-agent` uses for bad arguments, so a typo in a CI
 * script fails the step instead of running an audit with the flag left out.
 */

/** Exit code for a usage error (unknown command or option). `muraqib-agent` uses the same code. */
export const EXIT_USAGE = 2;

/** An unknown command or option; `message` is the whole text printed on stderr. */
export class UsageError extends Error {
  override readonly name = "UsageError";
}

/**
 * Build the text of a usage error: the headline, an optional suggestion and the pointer to `--help`.
 *
 * @param headline - What was wrong, e.g. `Unknown argument: --bogus`
 * @param suggestion - A known name the user probably meant
 * @returns The lines to print on stderr
 */
export function usageMessage(headline: string, suggestion?: string): string {
  const lines = [headline];
  if (suggestion !== undefined) lines.push(`Did you mean ${suggestion}?`);
  lines.push("Run 'muraqib --help' for usage.");
  return lines.join("\n");
}
