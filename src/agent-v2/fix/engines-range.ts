/**
 * Where a Node.js range for `engines.node` comes from. A fixed number would be wrong for most projects, so the range is
 * read from what the project itself depends on: a framework or bundler that refuses to run on an older Node.js sets the
 * lowest Node.js the project can claim. Only dependencies whose requirement is documented by their authors are listed;
 * anything else gets no rule and the caller falls back to {@link FALLBACK_ENGINES_NODE}.
 */

/** Written only when no dependency of the project sets a minimum. It is a default, not a derived value. */
export const FALLBACK_ENGINES_NODE = ">=18.0.0";

/** What decided the range: the dependency and its declared version range, and what that dependency needs. */
export interface EnginesDerivation {
  /** The range to write. */
  range: string;
  /** `derived` from a dependency, or the labelled `fallback`. */
  origin: "derived" | "fallback";
  /** One sentence for the plan and the report. */
  explanation: string;
}

interface NodeRule {
  /** Lowest dependency major the rule applies to. */
  fromMajor: number;
  /** Lowest Node.js version `[major, minor, patch]` the range allows; rules are compared by it. */
  min: readonly [number, number, number];
  range: string;
}

/**
 * Node.js requirements of the dependencies' own documentation (package `engines` fields). The most specific rule is the
 * one with the highest `fromMajor` that the project's major reaches.
 */
const RULES: Readonly<Record<string, readonly NodeRule[]>> = {
  vite: [
    { fromMajor: 5, min: [18, 0, 0], range: "^18.0.0 || ^20.0.0 || >=22.0.0" },
    { fromMajor: 7, min: [20, 19, 0], range: "^20.19.0 || >=22.12.0" },
  ],
  next: [
    { fromMajor: 13, min: [16, 14, 0], range: ">=16.14.0" },
    { fromMajor: 14, min: [18, 17, 0], range: ">=18.17.0" },
    { fromMajor: 15, min: [18, 18, 0], range: ">=18.18.0" },
    { fromMajor: 16, min: [20, 9, 0], range: ">=20.9.0" },
  ],
};

/** The dependency sections of `package.json` that are read. */
const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

/** Major of a declared version range (`^7.1.0`, `~5.4`, `>=6`, `7.x`), or undefined for `latest`, a tag, a URL or a workspace link. */
export function majorOf(declared: string): number | undefined {
  const match = /^\s*(?:[\^~]|>=?|=|v)?\s*(\d+)(?:\.|\s|$)/.exec(declared);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function declaredVersion(pkg: Record<string, unknown>, name: string): string | undefined {
  for (const section of SECTIONS) {
    const deps = pkg[section];
    const version = isRecord(deps) ? deps[name] : undefined;
    if (typeof version === "string") return version;
  }
  return undefined;
}

function isHigher(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

interface Candidate {
  rule: NodeRule;
  label: string;
}

/**
 * Chooses the `engines.node` range for a `package.json`: the requirement of the dependency that needs the newest Node.js,
 * or the labelled fallback.
 *
 * @param pkg - Parsed `package.json`
 * @returns The range and why it was chosen
 */
export function deriveEnginesRange(pkg: Record<string, unknown>): EnginesDerivation {
  let best: Candidate | undefined;
  for (const [name, rules] of Object.entries(RULES)) {
    const declared = declaredVersion(pkg, name);
    const major = declared === undefined ? undefined : majorOf(declared);
    if (declared === undefined || major === undefined) continue;
    const rule = [...rules].reverse().find((r) => major >= r.fromMajor);
    if (rule !== undefined && (best === undefined || isHigher(rule.min, best.rule.min))) best = { rule, label: `${name} ${declared}` };
  }
  if (best !== undefined) return { range: best.rule.range, origin: "derived", explanation: `derived from ${best.label}, which needs Node.js ${best.rule.range}` };
  return {
    range: FALLBACK_ENGINES_NODE,
    origin: "fallback",
    explanation: `FALLBACK, not derived: no dependency of this project sets a Node.js minimum, so ${FALLBACK_ENGINES_NODE} is only a default`,
  };
}
