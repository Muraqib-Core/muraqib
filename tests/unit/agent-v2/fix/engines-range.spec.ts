import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { deriveEnginesRange, FALLBACK_ENGINES_NODE, majorOf, suggestNodeEngines } from "../../../../src/agent-v2/fix/engines-range.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { put } from "./helpers.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

describe("majorOf", () => {
  test("reads the major of a declared range and ignores what is not a version", () => {
    expect(["^7.1.0", "~5.4", ">=6", "7.x", "v15.0.1", "16"].map(majorOf)).toEqual([7, 5, 6, 7, 15, 16]);
    expect(["latest", "next", "workspace:*", "npm:vite@7", "", "github:a/b"].map(majorOf)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("deriveEnginesRange", () => {
  test("Vite 7 needs a newer Node.js than Vite 5 and 6", () => {
    expect(deriveEnginesRange({ devDependencies: { vite: "^7.1.0" } })).toMatchObject({ range: "^20.19.0 || >=22.12.0", origin: "derived" });
    expect(deriveEnginesRange({ devDependencies: { vite: "^6.0.0" } }).range).toBe("^18.0.0 || ^20.0.0 || >=22.0.0");
    expect(deriveEnginesRange({ devDependencies: { vite: "~5.4.0" } }).range).toBe("^18.0.0 || ^20.0.0 || >=22.0.0");
  });

  test("Next.js: each major has its own minimum", () => {
    const rangeOf = (version: string): string => deriveEnginesRange({ dependencies: { next: version } }).range;
    expect([rangeOf("13.5.6"), rangeOf("^14.2.0"), rangeOf("15.1.0"), rangeOf("^16.0.0")]).toEqual([">=16.14.0", ">=18.17.0", ">=18.18.0", ">=20.9.0"]);
  });

  test("with several frameworks the one that needs the newest Node.js decides, and the explanation names it", () => {
    const derived = deriveEnginesRange({ dependencies: { next: "^15.0.0" }, devDependencies: { vite: "^7.0.0" } });
    expect(derived.range).toBe("^20.19.0 || >=22.12.0");
    expect(derived.explanation).toContain("vite ^7.0.0");
  });

  test("peer and optional dependencies count too", () => {
    expect(deriveEnginesRange({ peerDependencies: { vite: "^7.0.0" } }).origin).toBe("derived");
    expect(deriveEnginesRange({ optionalDependencies: { next: "^16.0.0" } }).origin).toBe("derived");
  });

  test("nothing known, an unreadable version or a version older than any rule gives the labelled fallback", () => {
    for (const pkg of [{}, { dependencies: { express: "^4.0.0" } }, { dependencies: { next: "latest" } }, { dependencies: { next: "12.0.0" } }, { dependencies: { vite: "4.5.0" } }, { dependencies: "x" }]) {
      const derived = deriveEnginesRange(pkg);
      expect(derived).toMatchObject({ range: FALLBACK_ENGINES_NODE, origin: "fallback" });
      expect(derived.explanation).toMatch(/^FALLBACK, not derived/);
    }
  });
});

describe("engines.node written by the fixer (real audit, apply mode)", () => {
  async function applied(dependencies: string): Promise<{ engines: unknown; titles: string[]; warnings: string[] }> {
    const root = mkdtempSync(join(tmpdir(), "agent-v2-engines-range-"));
    roots.push(root);
    put(root, "package.json", `{\n  "name": "web",\n  "version": "1.0.0",\n  ${dependencies}\n}\n`);
    put(root, ".gitignore", "node_modules\n");
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const kept = result.outcomes.filter((o) => o.fix.fixClass === "config-engines");
    const parsed = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as { engines?: unknown };
    return { engines: parsed.engines, titles: kept.map((o) => o.fix.title), warnings: kept.flatMap((o) => o.fix.warnings) };
  }

  test("a Vite 7 project gets the Vite 7 range, not >=18", async () => {
    const out = await applied('"devDependencies": { "vite": "^7.1.0" }');
    expect(out.engines).toEqual({ node: "^20.19.0 || >=22.12.0" });
    expect(out.titles[0]).toContain("(derived)");
    expect(out.warnings.join(" ")).toContain("derived from vite ^7.1.0");
  });

  test("a Next.js 16 project gets >=20.9.0", async () => {
    expect((await applied('"dependencies": { "next": "^16.0.1" }')).engines).toEqual({ node: ">=20.9.0" });
  });

  test("a project with no known dependency gets the fallback and the plan says so", async () => {
    const out = await applied('"dependencies": { "express": "^4.19.0" }');
    expect(out.engines).toEqual({ node: ">=18.0.0" });
    expect(out.titles[0]).toContain("(fallback)");
    expect(out.warnings.join(" ")).toContain("FALLBACK, not derived");
  });
});

describe("suggestNodeEngines", () => {
  const project = (pkg: string | undefined): string => {
    const root = mkdtempSync(join(tmpdir(), "engines-suggest-"));
    roots.push(root);
    if (pkg !== undefined) put(root, "package.json", pkg);
    return root;
  };

  test("a project whose dependency sets a minimum gets a derived range and says where it came from", () => {
    expect(suggestNodeEngines(project('{ "devDependencies": { "vite": "^7.1.0" } }'))).toEqual({ range: "^20.19.0 || >=22.12.0", derived: true, source: "vite ^7.1.0" });
  });

  test("with no such dependency the default is returned and labelled as not derived", () => {
    const suggestion = suggestNodeEngines(project('{ "dependencies": { "express": "^4.0.0" } }'));
    expect(suggestion).toMatchObject({ range: FALLBACK_ENGINES_NODE, derived: false });
    expect(suggestion.source).toContain("no dependency");
  });

  test("a missing, unreadable or non-object package.json gives the labelled default, never an error", () => {
    for (const root of [project(undefined), project("{ not json"), project("[1, 2]"), project("null")]) {
      expect(suggestNodeEngines(root)).toMatchObject({ range: FALLBACK_ENGINES_NODE, derived: false });
    }
  });

  test("gives the same range the fixer writes", () => {
    const pkg = { dependencies: { next: "^15.1.0" } };
    expect(suggestNodeEngines(project(JSON.stringify(pkg))).range).toBe(deriveEnginesRange(pkg).range);
    expect(deriveEnginesRange(pkg).source).toBe("next ^15.1.0");
    expect(deriveEnginesRange({}).source).toBe("none");
  });
});
