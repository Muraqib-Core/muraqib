import { ManagerCommandError, runManager } from "../../../utils/run-manager.js";
import * as fs from "node:fs";
import * as path from "node:path";
import type {
  ResolutionPlan,
  ApprovalDecision,
  ResolutionResult,
  VerificationStepResult,
  PackageChange,
} from "./resolution-plan.js";
import { DependencyGraph } from "./dependency-graph.js";
import type { PackageManifest } from "./dependency-graph.js";
import { runVerification } from "./resolution-verifier.js";
import { readLockedVersions } from "../../../utils/installed-version.js";
import { stripBom } from "../../../shared/json-text.js";
import { assertWriteStaysInside } from "../../../shared/fs-safe.js";

/**
 * Resolution applier class.
 */
export class ResolutionApplier {
  private graph: DependencyGraph;

  constructor(graph: DependencyGraph) {
    this.graph = graph;
  }

  /**
   * Applies an approved resolution plan.
   * STRICT APPROVAL BOUNDARY: Requires decision === "approved".
   */
  public async apply(
    plan: ResolutionPlan,
    decision: ApprovalDecision
  ): Promise<ResolutionResult> {
    // 1. HARD APPROVAL BOUNDARY CHECK
    if (decision !== "approved") {
      return {
        applied: false,
        status: "rejected",
        message: "Resolution cancelled. No changes were applied.",
      };
    }

    // A linked package.json or lockfile would have the file it points to rewritten, here or by the package manager.
    try {
      for (const file of this.projectFiles()) assertWriteStaysInside(this.graph.projectPath, file);
    } catch (err: unknown) {
      return { applied: false, status: "failed", message: err instanceof Error ? err.message : String(err) };
    }

    // 2. STALE PLAN PROTECTION
    const staleCheck = this.verifyProjectState(plan);
    if (!staleCheck.valid) {
      return {
        applied: false,
        status: "stale",
        message: `Plan is stale and cannot be applied: ${staleCheck.reason}`,
      };
    }

    const originalFiles = this.captureProjectFiles();

    // 3. MUTATION: Update package.json
    try {
      this.mutatePackageJson(plan.changes);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        applied: false,
        status: "failed",
        message: `Failed to update package.json: ${msg}`,
      };
    }

    // 4. PACKAGE MANAGER & LOCKFILE UPDATE
    const cancel = new AbortController();
    const onSignal = (name: "SIGINT" | "SIGTERM"): void => {
      cancelledBy = name;
      cancel.abort();
    };
    let cancelledBy: "SIGINT" | "SIGTERM" | undefined;
    const onInt = (): void => onSignal("SIGINT");
    const onTerm = (): void => onSignal("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    try {
      await this.runPackageManagerInstall(cancel.signal);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      this.restoreProjectFiles(originalFiles);
      const cancelled = err instanceof ManagerCommandError && err.kind === "cancelled";
      return {
        applied: false,
        status: "failed",
        ...(cancelled ? { cancelled: true, ...(cancelledBy === undefined ? {} : { signal: cancelledBy }) } : {}),
        message: cancelled
          ? "Cancelled. package.json and the lockfile were restored to their original content; run a clean install before continuing."
          : `Package manager failed. package.json and the lockfile were restored; run a clean install before continuing: ${msg}`,
        appliedChanges: plan.changes,
        rolledBack: true,
      };
    }

    // 5. POST-MUTATION VERIFICATION
    let verificationResults: VerificationStepResult[];
    try {
      verificationResults = await this.runVerification(plan, cancel.signal);
    } finally {
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
    }
    if (cancel.signal.aborted) {
      this.restoreProjectFiles(originalFiles);
      return {
        applied: false,
        status: "failed",
        cancelled: true,
        ...(cancelledBy === undefined ? {} : { signal: cancelledBy }),
        message: "Cancelled. package.json and the lockfile were restored to their original content; run a clean install before continuing.",
        appliedChanges: plan.changes,
        rolledBack: true,
      };
    }
    const hasFailures = verificationResults.some((r) => !r.passed);

    if (hasFailures) {
      const failedSteps = verificationResults
        .filter((r) => !r.passed)
        .map((r) => `${r.step} (${r.message})`)
        .join(", ");

      this.restoreProjectFiles(originalFiles);
      return {
        applied: false,
        status: "failed",
        message: `Verification failed. package.json and the lockfile were restored; run a clean install before continuing: ${failedSteps}`,
        appliedChanges: plan.changes,
        verificationResults,
        rolledBack: true,
      };
    }

    return {
      applied: true,
      status: "applied",
      message: "Resolution completed successfully.",
      appliedChanges: plan.changes,
      verificationResults,
    };
  }

  /**
   * Verifies that the current project state matches the state used to generate the plan.
   */
  private verifyProjectState(plan: ResolutionPlan): { valid: boolean; reason?: string } {
    const pkgPath = path.join(this.graph.projectPath, "package.json");
    if (!fs.existsSync(pkgPath)) {
      return { valid: false, reason: "package.json no longer exists" };
    }

    if (plan.baseFingerprint && this.graph.createFingerprint() !== plan.baseFingerprint) {
      return {
        valid: false,
        reason: "project manifest, lockfile, or package-manager configuration changed",
      };
    }

    let pkg: PackageManifest;
    try {
      pkg = JSON.parse(stripBom(fs.readFileSync(pkgPath, "utf8")));
    } catch {
      return { valid: false, reason: "Unable to parse package.json" };
    }

    const allDeps: Record<string, string> = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
      ...(pkg.peerDependencies ?? {}),
      ...(pkg.optionalDependencies ?? {}),
    };

    const lockedVersion = readLockedVersions(this.graph.projectPath);
    for (const change of plan.changes) {
      const declared = allDeps[change.packageName];
      if (!declared) {
        return {
          valid: false,
          reason: `Package '${change.packageName}' is no longer declared in package.json`,
        };
      }

      // The same order the plan's current version came from: what is installed, locked, then declared.
      const expected = lockedVersion(change.packageName, declared)?.version ?? declared.replace(/[\^~]/g, "");
      const installedMeta = this.graph.getInstalledMeta(change.packageName);

      if (installedMeta) {
        if (installedMeta.version !== change.currentVersion) {
          return {
            valid: false,
            reason: `Installed version for '${change.packageName}' changed from ${change.currentVersion} to ${installedMeta.version}`,
          };
        }
      } else if (expected !== change.currentVersion) {
        return {
          valid: false,
          reason: `Declared version for '${change.packageName}' (${expected}) does not match planned version (${change.currentVersion})`,
        };
      }
    }

    return { valid: true };
  }

  /**
   * Mutates dependency versions in package.json preserving range prefixes.
   */
  private mutatePackageJson(changes: PackageChange[]): void {
    const pkgPath = path.join(this.graph.projectPath, "package.json");
    const content = fs.readFileSync(pkgPath, "utf8");
    const pkg = JSON.parse(stripBom(content));

    for (const change of changes) {
      const target = change.targetVersion;
      let matchedSection = false;

      for (const section of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ] as const) {
        if (pkg[section] && pkg[section][change.packageName]) {
          const currentDecl: string = pkg[section][change.packageName];
          const simpleDeclaration = currentDecl.match(
            /^([~^]?)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
          );
          if (!simpleDeclaration) {
            throw new Error(
              `Unsupported version declaration '${currentDecl}' for '${change.packageName}'. ` +
              "Only exact, caret, and tilde semver declarations can be changed automatically."
            );
          }
          const prefix = simpleDeclaration[1] ?? "";
          pkg[section][change.packageName] = `${prefix}${target}`;
          matchedSection = true;
          break;
        }
      }

      if (!matchedSection) {
        if (!pkg.dependencies) pkg.dependencies = {};
        pkg.dependencies[change.packageName] = target;
      }
    }

    // Keep the byte order mark and the CRLF line endings a Windows editor wrote.
    const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    fs.writeFileSync(pkgPath, bom + (JSON.stringify(pkg, null, 2) + "\n").replace(/\n/g, eol), "utf8");
  }

  private projectFiles(): Set<string> {
    return new Set<string>([
      path.join(this.graph.projectPath, "package.json"),
      this.graph.lockfilePath ?? this.expectedLockfilePath(),
    ]);
  }

  private captureProjectFiles(): Map<string, Buffer | null> {
    const files = this.projectFiles();

    const snapshot = new Map<string, Buffer | null>();
    for (const file of files) {
      snapshot.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
    }
    return snapshot;
  }

  private expectedLockfilePath(): string {
    const lockfiles: Record<string, string> = {
      pnpm: "pnpm-lock.yaml",
      npm: "package-lock.json",
      yarn: "yarn.lock",
      bun: "bun.lockb",
    };
    return path.join(this.graph.projectPath, lockfiles[this.graph.packageManager]!);
  }

  private restoreProjectFiles(snapshot: Map<string, Buffer | null>): void {
    for (const [file, content] of snapshot) {
      if (content === null) {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } else {
        fs.writeFileSync(file, content);
      }
    }
  }

  /**
   * Runs the correct package manager without hardcoding. Async, with a process-tree kill on timeout or cancel
   * (see `runManager`); the timeout is 5 minutes unless `MURAQIB_PM_TIMEOUT_MS` says otherwise.
   */
  private async runPackageManagerInstall(signal: AbortSignal): Promise<void> {
    await runManager(this.graph.packageManager, ["install"], { cwd: this.graph.projectPath, signal });
  }

  private async runVerification(plan: ResolutionPlan, signal: AbortSignal): Promise<VerificationStepResult[]> {
    return runVerification(this.graph, plan, signal);
  }
}
