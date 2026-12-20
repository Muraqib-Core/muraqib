import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { countOccurrences, performDeadCodeAudit } from "../../../src/rules/dead-code-guard";

const SEED_FIRST = 1;
const SEED_SECOND = 2;
const SEED_THIRD = 3;
const SEED_FOURTH = 7;
const SEEDS: readonly number[] = [SEED_FIRST, SEED_SECOND, SEED_THIRD, SEED_FOURTH];
const FILE_COUNT = 40;
const MAX_EXPORTS_PER_FILE = 4;
const MAX_MENTIONS_PER_FILE = 4;

// Mulberry32 constants.
const STEP = 0x6d2b79f5;
const SHIFT_A = 15;
const SHIFT_B = 7;
const MIX = 61;
const SHIFT_C = 14;
const UINT32_RANGE = 4294967296;

/** Small deterministic generator, so a failure can be reproduced from its seed. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + STEP) | 0;
    let t = Math.imul(state ^ (state >>> SHIFT_A), 1 | state);
    t = (t + Math.imul(t ^ (t >>> SHIFT_B), MIX | t)) ^ t;
    return ((t ^ (t >>> SHIFT_C)) >>> 0) / UINT32_RANGE;
  };
}

type Kind = "function" | "const" | "interface" | "type";
const KINDS: readonly Kind[] = ["function", "const", "interface", "type"];

interface Exported {
  name: string;
  kind: Kind;
}

function declaration({ name, kind }: Exported): string {
  if (kind === "function") return `export function ${name}(): number { return 1; }`;
  if (kind === "const") return `export const ${name} = 1;`;
  if (kind === "interface") return `export interface ${name} { value: number }`;
  return `export type ${name} = number;`;
}

/** The names listed in parentheses at the end of each `path:line (a, b)` entry. */
function namesOf(entries: readonly string[]): string[] {
  return entries.flatMap((entry) => {
    const open = entry.lastIndexOf("(");
    return open < 0 ? [] : entry.slice(open + 1, -1).split(", ").filter((name) => name !== "");
  });
}

/** What a plain per-file scan decides: no index, every other file is asked in turn. */
function expectedUnused(exportsByFile: ReadonlyMap<string, Exported[]>, sources: ReadonlyMap<string, string>): string[] {
  return [...exportsByFile.entries()]
    .flatMap(([file, list]) => list.map((entry) => ({ file, ...entry })))
    .filter(({ file, name, kind }) => {
      const own = sources.get(file) ?? "";
      if ((kind === "interface" || kind === "type") && countOccurrences(own, name) > 1) return false;
      return ![...sources].some(([other, content]) => other !== file && countOccurrences(content, name) > 0);
    })
    .map(({ name }) => name);
}

describe("dead-code unused-export index parity", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-dead-parity-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(SEEDS)("reports exactly the exports a per-file scan would (seed %i)", (seed) => {
    const random = mulberry32(seed);
    const below = (limit: number): number => Math.floor(random() * limit);
    const pick = <T>(items: readonly T[]): T => items[below(items.length)] as T;

    const exportsByFile = new Map<string, Exported[]>(
      Array.from({ length: FILE_COUNT }, (_, f) => [
        `lib/mod${f}.ts`,
        Array.from({ length: 1 + below(MAX_EXPORTS_PER_FILE) }, (__, e) => ({ name: `Sym${f}x${e}`, kind: pick(KINDS) })),
      ])
    );
    const allNames = [...exportsByFile.values()].flat().map(({ name }) => name);

    // Each file mentions a few random symbols of other files (and sometimes of its own).
    const sources = new Map<string, string>(
      [...exportsByFile].map(([file, list]) => {
        const mentions = Array.from({ length: below(MAX_MENTIONS_PER_FILE) }, (_, m) => `const use${m} = ${pick(allNames)};`);
        return [file, [...list.map(declaration), ...mentions].join("\n") + "\n"];
      })
    );
    // Consumers outside the exporting folder: a spec, a plain JS script and a TSX component.
    sources.set("consumers/a.spec.ts", `${pick(allNames)}; ${pick(allNames)};\n`);
    sources.set("consumers/b.mjs", `${pick(allNames)};\n`);
    sources.set("consumers/c.tsx", `const View = () => <div>{${pick(allNames)}}</div>;\n`);

    [...sources].forEach(([file, content]) => {
      const target = path.join(dir, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    });

    const expected = expectedUnused(exportsByFile, sources).sort();
    const reported = namesOf(performDeadCodeAudit(dir).unusedExports).sort();

    expect(reported).toEqual(expected);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(allNames.length);
  });

  it("does not count a name that only the exporting file mentions", () => {
    fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
    fs.writeFileSync(path.join(dir, "lib/self.ts"), "export const lonely = 1;\nconst again = lonely + lonely;\n");
    fs.writeFileSync(path.join(dir, "lib/other.ts"), "export const shared = 1;\n");
    fs.writeFileSync(path.join(dir, "lib/user.ts"), "import { shared } from './other';\nexport const user = shared;\n");

    const unused = namesOf(performDeadCodeAudit(dir).unusedExports);

    expect(unused).toContain("lonely");
    expect(unused).not.toContain("shared");
  });
});
