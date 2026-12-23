/**
 * Where a Node.js range for `engines.node` comes from. A fixed number would be wrong for most projects, so the range is
 * derived from what the project says it runs on (version files, Dockerfiles, CI: `node-sources.ts`) and from what it
 * depends on: a framework or bundler that refuses to run on an older Node.js sets the lowest Node.js the project can
 * claim (only requirements documented by their authors are listed). With no reliable source, or sources that
 * disagree, {@link decideEnginesRange} gives no range and the fix is left to a person.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripBom } from "../../shared/json-text.js";
import { readNodeDeclarations, type NodeDeclaration, type NodeVersion } from "./node-sources.js";

/** A default for advice texts only, when nothing can be derived. The fixer never writes it. */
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

/** A version with its unwritten parts read as `missing` (0 for "lowest of the line", Infinity for "newest"). */
function triple(version: NodeVersion, missing: number): [number, number, number] {
  return [version.major, version.minor ?? missing, version.patch ?? missing];
}

/** Whether a version is allowed by a range of `^a.b.c` and `>=a.b.c` alternatives (the only forms in {@link RULES}). */
function satisfies(version: NodeVersion, range: string): boolean {
  const actual = triple(version, Number.MAX_SAFE_INTEGER);
  return range.split("||").some((alternative) => {
    const [, operator, major, minor, patch] = /^\s*(\^|>=)(\d+)\.(\d+)\.(\d+)\s*$/.exec(alternative) ?? [];
    const minimum = [Number(major), Number(minor), Number(patch)] as const;
    return (operator !== "^" || version.major === minimum[0]) && !isHigher(minimum, actual);
  });
}

type Declared = NodeDeclaration & { version: NodeVersion };

const describe = (all: readonly NodeDeclaration[]): string => [...new Set(all.map((d) => `${d.file} (${d.text})`))].join(", ");

/** Two kinds of source that name no major version in common, or undefined when all of them overlap. */
function disagreement(declared: readonly Declared[]): string | undefined {
  const kinds = [...new Set(declared.map((d) => d.kind))].map((kind) => declared.filter((d) => d.kind === kind));
  for (const [index, first] of kinds.entries()) {
    const majors = new Set(first.map((d) => d.version.major));
    const other = kinds.slice(index + 1).find((group) => !group.some((d) => majors.has(d.version.major)));
    if (other !== undefined) return `the Node.js versions of this project disagree: ${describe(first)} against ${describe(other)}`;
  }
  return undefined;
}

/** What {@link decideEnginesRange} answers: the range to write, or why a person has to choose it. */
export type EnginesDecision = { ok: true; range: string; source: string; explanation: string } | { ok: false; reason: string };

/**
 * The `engines.node` range of a project: its lowest declared Node.js version, or the requirement of its dependencies.
 * No range when a declaration cannot be read, when the sources disagree, when a declared version is too old for a
 * dependency, or when there is no source at all.
 *
 * @param projectRoot - The real project folder
 * @param pkg - Parsed `package.json`
 * @returns The range and what it came from, or the reason the field is left to a person
 */
export function decideEnginesRange(projectRoot: string, pkg: Record<string, unknown>): EnginesDecision {
  const manual = (why: string): EnginesDecision => ({ ok: false, reason: `${why}: add engines.node by hand` });
  const all = readNodeDeclarations(projectRoot);
  const unreadable = all.filter((d) => d.version === "unknown");
  if (unreadable.length > 0) return manual(`cannot tell which Node.js version ${describe(unreadable)} means`);
  const declared = all.filter((d): d is Declared => typeof d.version === "object");
  const dependency = deriveEnginesRange(pkg);
  const needed = dependency.origin === "derived" ? dependency : undefined;
  if (declared.length === 0) {
    if (needed !== undefined) return { ok: true, range: needed.range, source: needed.source, explanation: needed.explanation };
    return manual("no reliable source for the range: no dependency of the project sets a Node.js minimum, and no Dockerfile, CI configuration or version file (such as .nvmrc) names a version");
  }
  const conflict = disagreement(declared);
  if (conflict !== undefined) return manual(conflict);
  const tooOld = needed === undefined ? [] : declared.filter((d) => !satisfies(d.version, needed.range));
  if (needed !== undefined && tooOld.length > 0) return manual(`${needed.source} needs Node.js ${needed.range}, but the project also declares ${describe(tooOld)}`);
  const floor = declared.map((d) => triple(d.version, 0)).reduce((low, next) => (isHigher(low, next) ? next : low));
  const source = describe(declared);
  // A dependency's own range is kept unless the project's floor is a newer major than anything that range starts at.
  const newestStart = needed === undefined ? 0 : Math.max(...[...needed.range.matchAll(/(\d+)\.\d+\.\d+/g)].map((m) => Number(m[1])));
  if (needed !== undefined && floor[0] <= newestStart) return { ok: true, range: needed.range, source: `${needed.source} and ${source}`, explanation: `derived from ${needed.source}, and allowed by every declared version: ${source}` };
  const range = `>=${floor.join(".")}`;
  return { ok: true, range, source, explanation: `derived from the lowest Node.js version the project declares: ${source}` };
}

/** The `engines.node` suggestion for a project folder. */
export interface NodeEnginesSuggestion {
  /** The range to suggest. */
  range: string;
  /** True when the project's files or dependencies decided it; false when it is only the {@link FALLBACK_ENGINES_NODE} default. */
  derived: boolean;
  /** What decided it (`vite ^7.1.0`, `.nvmrc (20)`), or why nothing did. */
  source: string;
}

/**
 * The `engines.node` range to suggest for the project in `projectRoot`, by the same rules `muraqib-agent fix` writes
 * (see {@link decideEnginesRange}). A missing, unreadable or invalid `package.json` is read as empty, never an error:
 * the config audit reports those cases on its own. When nothing can be derived the labelled default is returned.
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
  const decision = decideEnginesRange(projectRoot, isRecord(parsed) ? parsed : {});
  return decision.ok ? { range: decision.range, derived: true, source: decision.source } : { range: FALLBACK_ENGINES_NODE, derived: false, source: decision.reason };
}
