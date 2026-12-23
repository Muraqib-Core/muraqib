import * as fs from "node:fs";
import * as path from "node:path";
import type { ScannerEngine, ScanContext, ScanResult } from "../../core/contracts/scanner-engine.js";
import { createScanIssue, type DependencyType, type ScanIssueInput } from "../../core/findings/finding.js";
import { readLockedPackages, type LockedPackages } from "./installed-packages.js";
import { queryOsv, queryOsvBatch, type OsvVulnerability, type OsvVulnerabilityEvent } from "./osv-client.js";
import { nonEmpty } from "../../../utils/defaults.js";
import { compareVersions } from "../../../utils/version-compare.js";
import { stripBom } from "../../../shared/json-text.js";
import { readLockedVersions, type LockedVersionLookup } from "../../../utils/installed-version.js";

import { findLockfile, readManifest, resolveLockedDependencies, type DeclaredDependency } from "./locked-dependencies.js";
import { workspaceMembers } from "../../../shared/workspaces.js";

interface PackageToScan {
  name: string;
  /** Name OSV is asked about: the real package behind an `npm:` alias. */
  registryName: string;
  declaredVersion: string;
  installedVersion: string;
  dependencyType: DependencyType;
  /** File the finding points at. */
  file: string;
  /** Finding key; the bare name only for a version the root `package.json` declares, which `resolve` may change. */
  key: string;
  /** True when neither node_modules nor a lock file says what is installed. */
  assumed: boolean;
}

/** Declarations that name local code, which has no registry version to check. */
const LOCAL_PROTOCOL = /^(?:workspace|link|file|portal):/;

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const PRERELEASE_MARKERS = ["-beta", "-rc", "-alpha"];

/** The event list of every range of every affected entry, skipping entries that have none. */
function* eventLists(vulns: OsvVulnerability[]): Generator<OsvVulnerabilityEvent[]> {
  for (const vuln of vulns) {
    for (const item of vuln.affected ?? []) {
      for (const range of item.ranges ?? []) {
        if (range.events) yield range.events;
      }
    }
  }
}

/** ">= introduced < fixed" from the first introduced and first fixed events; undefined when there are neither. */
function describeRange(events: OsvVulnerabilityEvent[]): string | undefined {
  const intro = events.find((e) => e.introduced)?.introduced;
  const fixed = events.find((e) => e.fixed)?.fixed;
  if (intro && fixed) return `>= ${intro} < ${fixed}`;
  if (fixed) return `< ${fixed}`;
  if (intro) return `>= ${intro}`;
  return undefined;
}

/**
 * Osv scanner class.
 */
export class OsvScanner implements ScannerEngine {
  readonly name = "osv";

  private readonly concurrencyLimit: number;

  constructor(concurrencyLimit = 10) {
    this.concurrencyLimit = concurrencyLimit;
  }

  /**
   * Supports.
   *
   * @param context - Context
   * @returns Supports result
   */
  supports(context: ScanContext): boolean {
    const pkgPath = path.join(context.projectPath, "package.json");
    return fs.existsSync(pkgPath);
  }

  /**
   * Scan.
   *
   * @param context - Context
   * @returns Scan result
   */
  async scan(context: ScanContext): Promise<ScanResult> {
    const pkgPath = path.join(context.projectPath, "package.json");
    if (!fs.existsSync(pkgPath)) {
      return {
        scanner: this.name,
        status: "success",
        findings: [],
      };
    }

    let packageJson: {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };

    try {
      packageJson = JSON.parse(stripBom(fs.readFileSync(pkgPath, "utf8")));
    } catch {
      return {
        scanner: this.name,
        status: "failed",
        findings: [],
        error: "Failed to parse package.json for dependency scanning.",
      };
    }

    const depTypes: Array<{ type: DependencyType; deps: Record<string, string> }> = [
      { type: "dependencies", deps: context.dependencies ?? packageJson.dependencies ?? {} },
      { type: "devDependencies", deps: context.devDependencies ?? packageJson.devDependencies ?? {} },
      { type: "peerDependencies", deps: packageJson.peerDependencies ?? {} },
      { type: "optionalDependencies", deps: packageJson.optionalDependencies ?? {} },
    ];

    const packageMap = new Map<string, { declaredVersion: string; dependencyType: DependencyType }>();
    for (const { type, deps } of depTypes) {
      for (const [name, version] of Object.entries(deps)) {
        if (!packageMap.has(name)) {
          packageMap.set(name, { declaredVersion: version, dependencyType: type });
        }
      }
    }

    const { packagesToScan, unresolved, batched } = this.targets(context.projectPath, packageMap);

    if (packagesToScan.length === 0 && unresolved.length === 0) {
      return {
        scanner: this.name,
        status: "success",
        findings: [],
      };
    }

    const findings: ScanIssueInput[] = [];
    let hasNetworkErrors = false;
    let hasTimeouts = false;
    let successfulQueries = 0;
    let skippedQueries = unresolved.length;
    const diagnostics: string[] = unresolved.map(
      (dep) => `Skipped ${dep.name}: '${dep.range}' did not resolve to an exact installed version.`
    );

    let toQuery = packagesToScan;
    if (batched) {
      const narrowed = await this.withAdvisories(packagesToScan);
      if ("error" in narrowed) return { scanner: this.name, status: "failed", findings: [], error: narrowed.error };
      toQuery = narrowed.toQuery;
      successfulQueries += packagesToScan.length - toQuery.length;
    }

    // Concurrency-limited execution
    await this.runWithConcurrency(
      toQuery,
      this.concurrencyLimit,
      async (pkg) => {
        if (!EXACT_VERSION.test(pkg.installedVersion)) {
          skippedQueries += 1;
          diagnostics.push(
            `Skipped ${pkg.name}: '${pkg.declaredVersion}' did not resolve to an exact installed version.`
          );
          return;
        }

        const queryResult = await queryOsv(pkg.registryName, pkg.installedVersion);

        if (queryResult.status === "timeout") {
          hasTimeouts = true;
          diagnostics.push(`OSV query timed out for ${pkg.name}@${pkg.installedVersion}.`);
          return;
        }

        if (queryResult.status === "unavailable" || queryResult.status === "error") {
          hasNetworkErrors = true;
          diagnostics.push(`OSV query failed for ${pkg.name}@${pkg.installedVersion}: ${queryResult.error}`);
          return;
        }

        successfulQueries += 1;

        const vulns = queryResult.data.vulns ?? [];
        if (vulns.length > 0) {
          const allFixedVersions = this.extractAllFixedVersions(vulns);
          const affectedRanges = this.extractAffectedRanges(vulns);

          findings.push({
            id: `osv-${pkg.key}`,
            title: `Dependency Problem: ${pkg.name}`,
            message: `Package '${pkg.name}'${pkg.registryName === pkg.name ? "" : ` (npm alias of '${pkg.registryName}')`} (${pkg.installedVersion}) has ${vulns.length} known ${vulns.length > 1 ? "vulnerabilities" : "vulnerability"}.${pkg.assumed ? " No node_modules or lock file entry: this is the lowest version package.json allows." : ""}`,
            severity: "high",
            category: "security",
            source: this.name,
            confidence: pkg.assumed ? "inferred" : "confirmed",
            key: pkg.key,
            file: pkg.file,
            evidence: `Installed: ${pkg.installedVersion}, Declared: ${pkg.declaredVersion}`,
            // Do NOT generate pre-cooked remediation string. ResolutionEngine decides which resolution plans are valid.
            dependencyProblem: {
              package: pkg.name,
              installedVersion: pkg.installedVersion,
              declaredVersion: pkg.declaredVersion,
              dependencyType: pkg.dependencyType,
              advisoryCount: vulns.length,
              advisories: vulns.map((v) => ({
                id: v.id,
                summary: v.summary,
                details: v.details,
                ranges: v.affected?.flatMap((a) => a.ranges ?? []) ?? [],
              })),
              affectedRanges,
              fixedVersions: allFixedVersions,
              resolutionMetadata: {
                ecosystem: "npm",
                source: this.name,
              },
            },
          });
        }
      }
    );

    if (hasNetworkErrors || hasTimeouts || skippedQueries > 0) {
      return {
        scanner: this.name,
        status: successfulQueries > 0 ? "partial" : "failed",
        findings: findings.sort((a, b) => a.id.localeCompare(b.id)).map(createScanIssue),
        error: "One or more dependencies could not be verified by OSV.",
        diagnostics: diagnostics.sort(),
      };
    }

    return {
      scanner: this.name,
      status: "success",
      findings: findings.sort((a, b) => a.id.localeCompare(b.id)).map(createScanIssue),
    };
  }

  /**
   * A lockfile lists thousands of packages: one batch query says which have advisories, so only those are asked for
   * in detail. Every package stays when the endpoint has no batch query.
   */
  private async withAdvisories(packages: PackageToScan[]): Promise<{ toQuery: PackageToScan[] } | { error: string }> {
    const exact = packages.filter((pkg) => EXACT_VERSION.test(pkg.installedVersion));
    const batch = await queryOsvBatch(exact.map((pkg) => ({ name: pkg.registryName, version: pkg.installedVersion })));
    if (batch.status === "unsupported") return { toQuery: packages };
    if (batch.status !== "success") return { error: batch.error };
    const clean = new Set(exact.filter((_, index) => batch.vulnerable[index] === false));
    return { toQuery: packages.filter((pkg) => !clean.has(pkg)) };
  }

  /**
   * A declared dependency: the installed copy, else what a lockfile records for the declaration, else the
   * declaration without `^`/`~`, which is only assumed to be installed.
   */
  private fromDeclaration(
    projectPath: string,
    name: string,
    meta: { declaredVersion: string; dependencyType: DependencyType },
    lockedVersion: LockedVersionLookup
  ): PackageToScan {
    const declaredVersion = nonEmpty(meta.declaredVersion, "latest");
    const locked = lockedVersion(name, declaredVersion);
    const known = this.installedCopy(projectPath, name) ?? locked?.version;
    const aliased = /^npm:(@?[^@]+)/.exec(declaredVersion)?.[1];
    return {
      name,
      registryName: locked?.name ?? aliased ?? name,
      declaredVersion,
      installedVersion: known ?? declaredVersion.replace(/[\^~]/g, ""),
      dependencyType: meta.dependencyType,
      file: "package.json",
      key: name,
      assumed: known === undefined,
    };
  }

  /** The versions to check, from whichever source knows them, and the declarations none of them settles. */
  private targets(
    projectPath: string,
    declared: Map<string, { declaredVersion: string; dependencyType: DependencyType }>
  ): { packagesToScan: PackageToScan[]; unresolved: DeclaredDependency[]; batched: boolean } {
    // A workspace member has no lockfile of its own: the root one says what it installs.
    const member = this.fromWorkspaceLockfile(projectPath);
    if (member) return { packagesToScan: member.packages, unresolved: member.unresolved, batched: true };

    const locked = readLockedPackages(projectPath);
    if (locked) return { packagesToScan: this.fromLockfile(projectPath, declared, locked), unresolved: [], batched: true };

    this.addWorkspaceMembers(projectPath, declared);
    const lockedVersion = readLockedVersions(projectPath);
    const packagesToScan = Array.from(declared, ([name, meta]) => this.fromDeclaration(projectPath, name, meta, lockedVersion));
    return { packagesToScan, unresolved: [], batched: false };
  }

  /**
   * What a workspace member installs according to the lockfile above it, direct and transitive;
   * undefined when the project has its own lockfile or no ancestor lockfile lists it.
   */
  private fromWorkspaceLockfile(projectPath: string): { packages: PackageToScan[]; unresolved: DeclaredDependency[] } | undefined {
    const root = path.resolve(projectPath);
    const found = findLockfile(root);
    if (!found || found.importer === ".") return undefined;
    const lockfile = path.relative(root, found.file).split(path.sep).join("/");
    const { packages, unresolved } = resolveLockedDependencies(root);
    return {
      unresolved,
      packages: packages.map((locked) => {
        // An alias is reported under its real name, which the root package.json does not declare as a key.
        const direct = locked.declaredVersion !== undefined && !locked.declaredVersion.startsWith("npm:");
        return {
          name: locked.name,
          registryName: locked.name,
          declaredVersion: locked.declaredVersion ?? locked.version,
          installedVersion: locked.version,
          dependencyType: direct ? locked.dependencyType : "transitive",
          file: direct ? "package.json" : lockfile,
          key: direct ? locked.name : `${locked.name}@${locked.version}`,
          assumed: false,
        };
      }),
    };
  }

  /** Without a lockfile the workspace members' declarations are all that says what they use. */
  private addWorkspaceMembers(
    projectPath: string,
    declared: Map<string, { declaredVersion: string; dependencyType: DependencyType }>
  ): void {
    for (const member of workspaceMembers(projectPath)) {
      const manifest = readManifest(path.join(projectPath, member));
      for (const type of ["dependencies", "devDependencies", "optionalDependencies"] as const) {
        for (const [name, declaredVersion] of Object.entries(manifest?.[type] ?? {})) {
          if (!declared.has(name) && !LOCAL_PROTOCOL.test(declaredVersion)) {
            declared.set(name, { declaredVersion, dependencyType: type });
          }
        }
      }
    }
  }

  private installedCopy(projectPath: string, name: string): string | undefined {
    const file = path.join(projectPath, "node_modules", name, "package.json");
    if (!fs.existsSync(file)) return undefined;
    try {
      const installed = JSON.parse(stripBom(fs.readFileSync(file, "utf8"))) as { version?: string };
      return installed.version;
    } catch {
      return undefined;
    }
  }

  /**
   * Every locked `name@version`, plus any root declaration the lockfile does not list. The version a root
   * declaration resolves to keeps its declared range and dependency section.
   */
  private fromLockfile(
    projectPath: string,
    declared: Map<string, { declaredVersion: string; dependencyType: DependencyType }>,
    locked: LockedPackages
  ): PackageToScan[] {
    const scan = new Map<string, PackageToScan>(
      locked.packages.map(({ name, version, lockfile }) => [
        `${name}@${version}`,
        {
          name,
          registryName: name,
          declaredVersion: version,
          installedVersion: version,
          dependencyType: "transitive",
          file: lockfile,
          key: `${name}@${version}`,
          assumed: false,
        },
      ])
    );
    const lockedVersion = readLockedVersions(projectPath);
    for (const [name, meta] of declared) {
      if (LOCAL_PROTOCOL.test(meta.declaredVersion)) continue;
      let direct = this.fromDeclaration(projectPath, name, meta, lockedVersion);
      if (direct.assumed) {
        // A declaration the lockfile reader cannot match: the only locked version of the name is the installed one.
        const only = locked.onlyVersion(direct.registryName);
        if (only !== undefined) direct = { ...direct, installedVersion: only, assumed: false };
        else if (meta.dependencyType === "peerDependencies") continue;
      }
      scan.set(`${direct.registryName}@${direct.installedVersion}`, direct);
    }
    return [...scan.values()];
  }

  private extractAllFixedVersions(vulns: OsvVulnerability[]): string[] {
    const fixedSet = new Set<string>();
    for (const events of eventLists(vulns)) {
      for (const event of events) {
        if (event.fixed && !PRERELEASE_MARKERS.some((marker) => event.fixed?.includes(marker))) {
          fixedSet.add(event.fixed);
        }
      }
    }
    return Array.from(fixedSet).sort(compareVersions);
  }

  private extractAffectedRanges(vulns: OsvVulnerability[]): string[] {
    const ranges: string[] = [];
    for (const events of eventLists(vulns)) {
      const range = describeRange(events);
      if (range) ranges.push(range);
    }
    return Array.from(new Set(ranges));
  }

  private async runWithConcurrency<T, R>(
    items: T[],
    limit: number,
    fn: (item: T) => Promise<R>
  ): Promise<R[]> {
    const results: R[] = [];
    let index = 0;

    const worker = async () => {
      while (index < items.length) {
        const currentIndex = index++;
        const item = items[currentIndex];
        if (item !== undefined) {
          results[currentIndex] = await fn(item);
        }
      }
    };

    const workerCount = Math.min(limit, items.length);
    const workers = Array.from({ length: workerCount }, () => worker());
    await Promise.all(workers);
    return results;
  }
}
