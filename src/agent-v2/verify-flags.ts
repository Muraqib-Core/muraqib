/** Upper bound for `--verify-timeout`: one day, in seconds. */
export const MAX_VERIFY_TIMEOUT_SECONDS = 86_400;

/** The `--verify-cmd` / `--verify-timeout` settings shared by `fix` and `pr-description`. */
export interface VerifyFlagTarget {
  verifyCommands: string[];
  verifyTimeoutMs?: number;
}

/**
 * Reads one `--verify-cmd` / `--verify-timeout` flag into `target`.
 *
 * @param target - Argument bag that receives the value
 * @param flag - The flag that was given
 * @param value - The word after the flag
 * @returns A usage error message, or `undefined` when the value is fine
 */
export function applyVerifyFlag(target: VerifyFlagTarget, flag: "--verify-cmd" | "--verify-timeout", value: string | undefined): string | undefined {
  if (flag === "--verify-cmd") {
    if (value === undefined || value.trim() === "") return "--verify-cmd needs a non-empty command";
    target.verifyCommands.push(value);
    return undefined;
  }
  const seconds = value === undefined || value.trim() === "" ? Number.NaN : Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_VERIFY_TIMEOUT_SECONDS) return `--verify-timeout needs a number of seconds between 0 and ${MAX_VERIFY_TIMEOUT_SECONDS}`;
  target.verifyTimeoutMs = Math.round(seconds * 1000);
  return undefined;
}
