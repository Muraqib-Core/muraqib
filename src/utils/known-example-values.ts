/**
 * Registry of publicly documented example credentials and placeholder shapes.
 *
 * Vendors publish dummy keys in their documentation (AWS's `AKIAIOSFODNN7EXAMPLE`, Stripe's
 * `sk_test_4eC39...`, the jwt.io sample token) and projects copy them into READMEs, tests and
 * `.env.example` files. They have the exact format of a real key but grant nothing, so reporting
 * them as `critical` is a false positive that teaches users to ignore the scanner.
 *
 * This module answers one question: "is this value a known example or an obvious placeholder?".
 * It is deliberately conservative, because hiding a real key is far worse than reporting a dummy:
 *
 * - {@link KNOWN_EXAMPLE_VALUES} lists literals published by the vendor (exact match only).
 * - {@link isPlaceholderToken} accepts only shapes a real key cannot have: an ending of `EXAMPLE` /
 *   `EXAMPLEKEY` (the AWS convention), a body that is filler repeated (`xxxxxxxx`, `00000000`), or a
 *   body made of words (`your-key-here`, `replace-me`) split on `-` or `_`. An ascending run such as
 *   `ABCDEFGHIJKLMNOP` is deliberately NOT accepted: test fixtures use it as a stand-in for a real key.
 * - {@link isFakeTestValue} is for test and fixture files only (the caller checks the path): the value says
 *   `test` / `fake` / `dummy` / `mock` AND the rest is one short pattern cycled (`sk-test-` followed by `1234567890abcdef` twice).
 * - A real-format key that matches none of these is never touched.
 *
 * Callers decide what to do with a hit (skip it, or demote it); this module has no I/O and no state.
 * To acknowledge a single line by hand use the `muraqib-ignore-secret` marker instead.
 */

/**
 * Credentials that vendors publish in their own documentation. Exact, case-sensitive match.
 * Add a value only with a public source in the comment next to it.
 */
export const KNOWN_EXAMPLE_VALUES: ReadonlySet<string> = new Set([
  // AWS documentation (IAM, STS and CLI guides): example access key IDs and secret access keys.
  "AKIAIOSFODNN7EXAMPLE",
  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  "AKIAI44QH8DHBEXAMPLE",
  "je7MtGbClwBF/2Zp9Utk/h3yCo8nvbEXAMPLEKEY",
  ["ASIA", "IOSFODNN7EXAMPLE"].join(""),
  // The vendor prefix is joined at run time: a bundler folds "a" + "b" into one literal, and a full documented key in a
  // shipped bundle makes packaging tools (vsce, secret scanners) refuse it.
  // Stripe documentation: the test keys shown in the API reference and quickstarts.
  ["sk_test_", "4eC39HqLyjWDarjtT1zdp7dc"].join(""),
  ["pk_test_", "TYooMQauvdEDq54NiTphI7jx"].join(""),
  // GitHub documentation: the sample personal access token shown in "About authentication to GitHub".
  ["ghp_", "16C7e42F292c6912E7710c838347Ae178B4a"].join(""),
  // Azurite documentation: the well-known key of the local storage emulator (github.com/Azure/Azurite README).
  ["AccountKey=", "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw=="].join(""),
  // Azure Cosmos DB documentation: the well-known key of the local Cosmos DB emulator.
  ["AccountKey=", "C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw=="].join(""),
  // jwt.io debugger default token (HS256, subject "1234567890", name "John Doe").
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
]);

/**
 * Vendor prefixes removed before the body of a token is judged, longest first.
 * Matches the start of `sk_live_abc` and `AKIAxyz`; rejects `my_sk_live_abc` (anchored at the start).
 */
const TOKEN_PREFIX = /^(?:https:\/\/hooks\.slack\.com\/services\/T0+\/B0+\/|github_pat_|whsec_|sk_live_|pk_live_|sk_test_|pk_test_|rk_live_|rk_test_|xox[baprs]-|gh[pousr]_|AKIA|ASIA|AIza|sk-|npm_|glpat-|hf_|gsk_|shp(?:at|ss|ca|pa)_|do[opr]_v1_|sbp_|lin_api_)/;

/** Words that, as a whole `-` / `_` separated segment, say "fill this in" and never occur in a random key. */
const PLACEHOLDER_WORDS: ReadonlySet<string> = new Set([
  "your", "here", "example", "examples", "placeholder", "dummy", "fake", "sample", "replace", "changeme", "redacted", "xxx", "xxxx",
]);

/** AWS's convention for a documented dummy. Matches `AKIAIOSFODNN7EXAMPLE` and `...EXAMPLEKEY`; rejects a random-looking key. */
const EXAMPLE_SUFFIX = /EXAMPLE(?:KEY)?$/;

/** Shortest body that can be judged a repetition; below it a short id could match by chance. */
const MIN_PATTERN_BODY_LENGTH = 8;

/**
 * Filler characters repeated. Matches `xxxxxxxx`, `XXXXXXXX`, `********` and `00000000`; rejects `xxxxxxxy` and `aaaaaaaa`
 * (other letters are not filler by convention, and test fixtures use them as stand-ins for real keys).
 */
const REPEATED_CHARACTER = /^(?:x+|X+|\*+|0+)$/;

/**
 * A value that calls itself fake: an optional `sk-` / `sk-proj-` / `sk-ant-` prefix, then `test`, `fake`, `dummy` or
 * `mock` as a whole `-` / `_` separated segment, optional `key` / `token` / `secret` / `api` segments, and one last
 * segment (group 1). Matches `sk-test-abc` and `fake_api_key_abc`; rejects `sk_live_test_abc`, Stripe's `sk_test_abc`
 * (there `test` is the vendor's test mode, not a claim of fakery) and `sk-testabc`.
 */
const SELF_DECLARED_FAKE = /^(?:sk-(?:proj-|ant-)?)?(?:test|fake|dummy|mock)[-_](?:(?:test|fake|dummy|mock|api|key|token|secret)[-_])*([A-Za-z0-9]+)$/i;

/** Longest unit that counts as a short pattern: `1234567890abcdef`. */
const MAX_CYCLE_LENGTH = 16;
/** Shortest cycled body that is judged. */
const MIN_CYCLED_BODY_LENGTH = 16;

/** Whether `body` is one unit of at most {@link MAX_CYCLE_LENGTH} characters written at least twice (the last copy may be cut). */
function isShortCycle(body: string): boolean {
  if (body.length < MIN_CYCLED_BODY_LENGTH) return false;
  for (let unit = 1; unit <= MAX_CYCLE_LENGTH && unit * 2 <= body.length; unit++) {
    if (body.slice(unit) === body.slice(0, -unit)) return true;
  }
  return false;
}

/**
 * Tells whether a value in a test or fixture file is unmistakably made up: it says `test` / `fake` / `dummy` / `mock`
 * and what follows is a short pattern cycled. Both are required; a random body, or a cycled body without the word, is
 * not accepted. The caller must only apply it to test and fixture paths.
 *
 * @param value - The matched token text or the quoted literal
 * @returns `true` when the value is a self-declared dummy
 */
export function isFakeTestValue(value: string): boolean {
  const body = SELF_DECLARED_FAKE.exec(value)?.[1];
  return body !== undefined && isShortCycle(body);
}

function isRepeatedCharacter(body: string): boolean {
  return body.length >= MIN_PATTERN_BODY_LENGTH && REPEATED_CHARACTER.test(body);
}

function hasPlaceholderWord(body: string): boolean {
  return body.split(/[-_]/).some((segment) => PLACEHOLDER_WORDS.has(segment.toLowerCase()));
}

function bodyIsPlaceholder(body: string): boolean {
  return body.length > 0 && (isRepeatedCharacter(body) || hasPlaceholderWord(body));
}

/**
 * Tells whether a token-shaped value is an obvious placeholder: its end says `EXAMPLE`, or what follows the vendor
 * prefix is repeated filler (`x`, `*`, `0`), or words such as `your` / `here` / `placeholder`.
 * A random-looking key that matches none of these returns `false`, whatever its prefix.
 *
 * @param value - The matched token text (for example the `sk_live_` prefix followed by filler)
 * @returns `true` when the value cannot be a real credential
 */
export function isPlaceholderToken(value: string): boolean {
  return EXAMPLE_SUFFIX.test(value) || bodyIsPlaceholder(value.replace(TOKEN_PREFIX, ""));
}

/**
 * Tells whether a value is a credential the vendor published as an example, or an obvious placeholder.
 *
 * @param value - The matched token text or the quoted literal
 * @returns `true` when the value should not be reported as a leaked secret
 */
export function isKnownExampleValue(value: string): boolean {
  return KNOWN_EXAMPLE_VALUES.has(value) || isPlaceholderToken(value);
}

/** Documentation by extension. Matches `README.md` and `guide.mdx`; rejects `readme.ts`. */
const DOCUMENTATION_FILE = /\.(?:mdx?|rst|adoc|txt)$/i;
/** Committed env template. Matches `.env.example` and `.env.production.sample`; rejects `.env.local`. */
const ENV_TEMPLATE_FILE = /^\.env(?:\..+)?\.(?:example|sample|template|dist|defaults?)$/i;

/**
 * Tells whether a file is documentation or a committed template (`README.md`, `docs/**`, `.env.example`), where a
 * credential-shaped value is an illustration far more often than a leak. Backslashes are accepted.
 *
 * @param file - Project-relative path
 * @returns `true` for Markdown/reStructuredText/AsciiDoc/plain-text files and `.env.example`-style templates
 */
export function isDocumentationOrTemplatePath(file: string): boolean {
  const base = file.split("\\").join("/").split("/").pop() ?? "";
  return DOCUMENTATION_FILE.test(base) || ENV_TEMPLATE_FILE.test(base);
}
