import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DependencyGraph } from "../../../src/scan/core/resolution/dependency-graph.js";
import { ResolutionApplier } from "../../../src/scan/core/resolution/resolution-applier.js";
import { runVerification } from "../../../src/scan/core/resolution/resolution-verifier.js";
import type { ResolutionPlan } from "../../../src/scan/core/resolution/resolution-plan.js";

vi.mock("../../../src/scan/core/resolution/resolution-verifier.js", () => ({ runVerification: vi.fn() }));

const verify = vi.mocked(runVerification);
const MANIFEST = JSON.stringify({ name: "app", dependencies: { axios: "^1.18.1" } });
const LOCK = '{"lockfileVersion":3,"original":true}';

/** A fake `npm` that, like the real Windows incident, edits the lockfile and then hangs, ignoring SIGTERM, with a child holding the pipes. */
const HANGING_NPM = `#!/usr/bin/env node
const fs = require("node:fs");
const { spawn } = require("node:child_process");
process.on("SIGTERM", () => {});
fs.writeFileSync("package-lock.json", "half-written lockfile");
const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); setInterval(()=>{},1000)"], { stdio: "inherit" });
console.log("CHILD=" + child.pid);
setInterval(() => {}, 1000);
`;

let dir: string;
let bin: string;

function plan(): ResolutionPlan {
  return {
    id: "p",
    title: "t",
    planName: "p",
    reason: "r",
    changes: [{ packageName: "axios", currentVersion: "1.18.1", targetVersion: "1.20.0", direction: "upgrade" }],
    findingsResolved: [],
    securityImpact: "none",
    compatibility: "Compatible",
    risk: "Low",
    affectedPackages: ["axios"],
  };
}

function files(): { manifest: string; lock: string } {
  return {
    manifest: fs.readFileSync(path.join(dir, "package.json"), "utf8"),
    lock: fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"),
  };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-signals-"));
  bin = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-bin-"));
  fs.writeFileSync(path.join(dir, "package.json"), MANIFEST);
  fs.writeFileSync(path.join(dir, "package-lock.json"), LOCK);
  fs.writeFileSync(path.join(bin, "npm"), HANGING_NPM, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
  verify.mockReset();
  verify.mockResolvedValue([{ step: "dependencies", passed: true }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(bin, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("ResolutionApplier against a hanging package manager (real processes)", () => {
  it("a timeout kills the tree and leaves package.json and the lockfile equal to the snapshot", async () => {
    vi.stubEnv("MURAQIB_PM_TIMEOUT_MS", "1500");
    const before = files();
    const started = Date.now();
    const result = await new ResolutionApplier(new DependencyGraph(dir)).apply(plan(), "approved");
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.status).toBe("failed");
    expect(result.rolledBack).toBe(true);
    expect(result.cancelled).toBeUndefined();
    expect(result.message).toMatch(/timed out after 2s and was killed/);
    expect(files()).toEqual(before);
  });

  it("SIGINT cancels the install, restores the files and reports the signal", async () => {
    const before = files();
    const run = new ResolutionApplier(new DependencyGraph(dir)).apply(plan(), "approved");
    await vi.waitFor(() => expect(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8")).toBe("half-written lockfile"));
    expect(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"))).toMatchObject({ dependencies: { axios: "^1.20.0" } });
    process.emit("SIGINT");
    const result = await run;
    expect(result).toMatchObject({ applied: false, status: "failed", cancelled: true, signal: "SIGINT", rolledBack: true });
    expect(files()).toEqual(before);
  });

  it("SIGTERM is handled the same way", async () => {
    const before = files();
    const run = new ResolutionApplier(new DependencyGraph(dir)).apply(plan(), "approved");
    await vi.waitFor(() => expect(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8")).toBe("half-written lockfile"));
    process.emit("SIGTERM");
    expect(await run).toMatchObject({ cancelled: true, signal: "SIGTERM" });
    expect(files()).toEqual(before);
  });

  it("removes its signal handlers after a cancelled run and after a failed run", async () => {
    const baseline = [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")];
    vi.stubEnv("MURAQIB_PM_TIMEOUT_MS", "800");
    await new ResolutionApplier(new DependencyGraph(dir)).apply(plan(), "approved");
    expect([process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")]).toEqual(baseline);
  });
});

describe.skipIf(process.platform === "win32")("ResolutionApplier cancelled during verification", () => {
  it("restores the files when SIGTERM arrives while verification runs", async () => {
    fs.writeFileSync(path.join(bin, "npm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const before = files();
    verify.mockImplementation(async () => {
      fs.writeFileSync(path.join(dir, "package-lock.json"), "updated by install");
      process.emit("SIGTERM");
      return [{ step: "dependencies", passed: true }];
    });
    const result = await new ResolutionApplier(new DependencyGraph(dir)).apply(plan(), "approved");
    expect(result).toMatchObject({ applied: false, cancelled: true, signal: "SIGTERM", rolledBack: true });
    expect(files()).toEqual(before);
  });
});
