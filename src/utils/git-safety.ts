/**
 * Options for running git against a project that is being audited. Its `.git/config` is untrusted input, and
 * several settings there name a program for git to run.
 */

/** `core.fsmonitor` names a program git runs whenever it reads the index; put these before the subcommand. */
export const NO_FSMONITOR: readonly string[] = ["-c", "core.fsmonitor=false"];

/**
 * Stops the repository's hooks (`post-checkout`, `post-index-change`, `reference-transaction`, ...) from running.
 * Not for every call: it would hide the user's own `core.hooksPath` from `git config --get`.
 * Git for Windows accepts `/dev/null` too.
 */
export const NO_HOOKS: readonly string[] = ["-c", "core.hooksPath=/dev/null"];

/** For commands that print diffs: `diff.external`, textconv drivers and signature checking each run a configured program. */
export const NO_DIFF_PROGRAMS: readonly string[] = ["--no-ext-diff", "--no-textconv"];
