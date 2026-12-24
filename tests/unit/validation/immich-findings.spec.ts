import { afterEach, beforeEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { DependencyGuard } from "../../../src/core/dependency-guard.js";
import { ConfigGuard } from "../../../src/core/config-guard.js";
import { ImageGuard } from "../../../src/core/performance/image-guard.js";
import { performDeadCodeAudit } from "../../../src/rules/dead-code-guard.js";
import { discoverDockerFiles } from "../../../src/scan/core/context/docker-discovery.js";
import { DockerScanner } from "../../../src/scan/scanners/docker/docker-engine.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";

/** Regressions found by auditing immich-app/immich. */
describe("findings from a large monorepo", () => {
  let dir = "";

  const write = (file: string, content: string | Buffer): void => {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-monorepo-"));
    write("package.json", '{"name":"a","version":"1.0.0"}');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("a cycle through tsconfig paths is found", async () => {
    write("tsconfig.json", '{"compilerOptions":{"paths":{"src/*":["./src/*"]}}}');
    write("src/a.ts", "import { b } from 'src/b.js'; export const a = () => b;");
    write("src/b.ts", "import { a } from 'src/a.js'; export const b = () => a;");
    const result = await new DependencyGuard({ targetPath: dir }).run();
    expect(result.issues.map((i) => i.code)).toContain("DEPENDENCY_CIRCULAR");
  });

  test("compose files with an environment suffix are discovered", () => {
    for (const name of ["docker-compose.prod.yml", "compose-dev.yaml", "docker-compose.rootless.yml", "hwaccel.ml.yml"]) {
      write(name, "services: {}\n");
    }
    expect(discoverDockerFiles(dir).composeFiles.map((f) => path.basename(f)).sort()).toEqual([
      "compose-dev.yaml",
      "docker-compose.prod.yml",
      "docker-compose.rootless.yml",
    ]);
  });

  test("FROM builder-${DEVICE} is a stage reference, not a mutable tag", async () => {
    write("Dockerfile", "ARG DEVICE=cpu\nFROM node:22.1.0 AS builder-cpu\nFROM builder-${DEVICE} AS builder\nUSER node\n");
    const result = await new DockerScanner(undefined, false).scan({ projectPath: dir, files: [], dockerfiles: ["Dockerfile"] });
    expect(result.findings.map((f) => f.code)).not.toContain("IM-01");
  });

  test("a Docker finding is counted once when the scan layer runs too", async () => {
    write("Dockerfile", "FROM node:latest\nUSER node\n");
    const { results } = await collectAuditResults({ projectRoot: dir, modules: ["docker-guard"], scan: true });
    const mutable = results.flatMap((r) => r.issues).filter((i) => i.code === "IM-01");
    expect(mutable).toHaveLength(1);
  });

  test("decorated and default-exported declarations are not unused exports", () => {
    write("src/dto.ts", "@ExtraModel()\nexport class Registered {}\n@Tag\nexport class Bare {}\nexport class Dead {}\n");
    write("src/mail.tsx", "export const Mail = () => null;\nexport default Mail;\n");
    const unused = performDeadCodeAudit(dir).unusedExports.join("\n");
    expect(unused).toContain("Dead");
    expect(unused).not.toMatch(/Registered|Bare|Mail/);
  });

  test("an env file holding only references is informational", async () => {
    write(".env", 'export TOKEN="op://vault/item/token"\nexport STAGE=$ENVIRONMENT\n');
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["add", "-A"], { cwd: dir });
    const result = await new ConfigGuard({ projectRoot: dir }).run();
    expect(result.issues.find((i) => i.code === "CONFIG_TRACKED_ENV_FILE")?.severity).toBe("info");
  });

  test("app store screenshots are not reported as large images", async () => {
    const large = Buffer.alloc(600 * 1024);
    write("mobile/fastlane/metadata/android/en-US/images/1.png", large);
    write("mobile/android/metadata/en-US/images/2.png", large);
    write("web/static/hero.png", large);
    const result = await new ImageGuard(dir).run();
    expect(result.issues).toHaveLength(1);
  });
});
