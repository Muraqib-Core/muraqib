/**
 * Where a Node.js range for `engines.node` comes from. A fixed number would be wrong for most projects, so the range is
 * read from what the project itself depends on: a framework or bundler that refuses to run on an older Node.js sets the
 * lowest Node.js the project can claim. Only dependencies whose requirement is documented by their authors are listed;
 * anything else gets no rule and the caller falls back to {@link FALLBACK_ENGINES_NODE}.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripBom } from "../../shared/json-text.js";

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
  /** What decided it: the dependency and its declared range (`vite ^7.1.0`), or `none` for the fallback. */
  source: string;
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
  if (best !== undefined) return { range: best.rule.range, origin: "derived", source: best.label, explanation: `derived from ${best.label}, which needs Node.js ${best.rule.range}` };
  return {
    range: FALLBACK_ENGINES_NODE,
    origin: "fallback",
    source: "none",
    explanation: `FALLBACK, not derived: no dependency of this project sets a Node.js minimum, so ${FALLBACK_ENGINES_NODE} is only a default`,
  };
}

/** The `engines.node` suggestion for a project folder. */
export interface NodeEnginesSuggestion {
  /** The range to suggest. */
  range: string;
  /** True when a dependency of the project decided it; false when it is only the {@link FALLBACK_ENGINES_NODE} default. */
  derived: boolean;
  /** The dependency and its declared range that decided it (`vite ^7.1.0`), or a plain statement that nothing did. */
  source: string;
}

/**
 * The `engines.node` range to suggest for the project in `projectRoot`, by the same rules `muraqib-agent fix` writes
 * (see {@link deriveEnginesRange}). A missing, unreadable or invalid `package.json` gives the labelled fallback, never
 * an error: the config audit reports those cases on its own.
 *
 * @param projectRoot - Folder that holds `package.json`
 * @returns The range, whether it was derived, and what it was derived from
 */
export function suggestNodeEngines(projectRoot: string): NodeEnginesSuggestion {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(readFileSync(join(projectRoot, "package.json"), "utf-8")));
  } catch {
    parsed = undefined;
  }
  const derivation = deriveEnginesRange(isRecord(parsed) ? parsed : {});
  return { range: derivation.range, derived: derivation.origin === "derived", source: derivation.origin === "derived" ? derivation.source : "no dependency of the project sets a Node.js minimum" };
}
