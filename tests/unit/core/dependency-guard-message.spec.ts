import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performDependencyAudit } from "../../../src/core/dependency-guard.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";

const dirs: string[] = [];

function project(source: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-dep-msg-"));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", type: "module" }));
  fs.writeFileSync(path.join(dir, "src", "a.js"), source);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const CASES: ReadonlyArray<readonly [string, string, string]> = [
  ["url.parse", `url.parse("x");`, "/(?<![.\\w$])url\\.parse\\b/"],
  ["querystring", `querystring.parse("x");`, "/(?<![.\\w$])querystring\\.(?:parse|stringify|escape|unescape)\\b/"],
  ["crypto.createDecipher", `crypto.createDecipher("a", "b");`, "/\\bcrypto\\.createDecipher\\b/"],
  ["new Buffer()", `new Buffer(1);`, "/\\bnew\\s+Buffer\\s*\\(/"],
  ["Buffer()", `Buffer(1);`, "/(?<!\\bnew\\s+)(?<![.\\w$])\\bBuffer\\s*\\(/"],
  ["fs.exists", `import fs from "node:fs";\nfs.exists("x", () => {});`, "/\\bfs\\.exists\\s*\\(/"],
  ["process.binding", `process.binding("fs");`, "/\\bprocess\\.binding\\b/"],
  ["__dirname", `console.log(__dirname);`, "/__dirname\\b/"],
  ["require()", `require("x");`, "/(?<![.\\w$])require\\s*\\(/"],
];

describe("deprecated API messages", () => {
  test.each(CASES)("name %s, not the internal regular expression", (api, source, legacyPattern) => {
    const dir = project(source);
    const found = performDependencyAudit(dir).findings.filter((f) => f.code === "DEPENDENCY_DEPRECATED_API");
    expect(found).toHaveLength(1);
    const message = found[0]?.message ?? "";
    expect(message).toContain(`Deprecated API usage in src/a.js: ${api} -> `);

    // A baseline written by an earlier release, with the regular expression in the message, still matches.
    const issue = { code: "DEPENDENCY_DEPRECATED_API", severity: "warning" as const, title: "t", tags: [], location: { file: "src/a.js" } };
    const legacy = message.replace(`: ${api} -> `, `: ${legacyPattern} -> `);
    expect(fingerprintIssue(dir, "dependency-guard", { ...issue, message })).toBe(
      fingerprintIssue(dir, "dependency-guard", { ...issue, message: legacy }),
    );
  });
});
