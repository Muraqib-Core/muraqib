/**
 * Muraqib Core - Unified Developer Environment Guardian & Performance Auditor
 *
 * A comprehensive audit framework for Node.js/TypeScript projects that detects:
 * - Security vulnerabilities (SQL injection, XSS, secrets)
 * - Performance issues (memory leaks, bundle size, dead code)
 * - Architecture violations (circular dependencies, floating promises)
 * - Configuration problems (missing env vars, invalid settings)
 * - Docker/containerization best practices
 * - Compatibility issues with dependencies
 *
 * @example
 * ```typescript
 * import { BaseGuard, AuditContext, MemoryGuard } from 'muraqib-core';
 *
 * const context: AuditContext = {
 *   projectRoot: process.cwd(),
 *   timestamp: Date.now(),
 *   environment: 'production',
 *   nodeVersion: process.version,
 *   npmVersion: '9.0.0',
 *   gitBranch: 'main',
 *   gitCommit: 'abc123def456',
 * };
 *
 * const guard = new MemoryGuard(context);
 * const result = await guard.run();
 * console.log(result); // { status, module, issues, message, duration }
 * ```
 *
 * @packageDocumentation
 */

// Core Types and Base Classes
export * from "./core/types.js";
/** Pure 0-100 security scorecard (severity/domain breakdown, critical hard cap) */
export * from "./core/scorecard.js";
export { BaseGuard } from "./core/base-guard.js";
/** Guards for the workflow audits: bundle budget, render blocking, HTTP optimizer, cache settings and environment validation */
export { BundleBudgetGuard } from "./rules/bundle-budget-guard.js";
export { RenderBlockingGuard } from "./core/performance/render-blocking-guard.js";
export { HttpOptimizerGuard } from "./core/performance/http-optimizer-guard.js";
export { CachePerformanceGuard } from "./core/performance/cache-performance-guard.js";
export { EnvGuard, type EnvGuardOptions } from "./core/env-guard.js";
export { GuardFactory } from "./core/guard-factory.js";
export type { GuardProvider } from "./core/guard-factory.js";
import { AuditOrchestrator } from "./core/orchestrator.js";
import { buildAuditContext } from "./core/audit-context.js";
import { runAuditWorkflow } from "./cli/workflow.js";
import { applyMuraqibIgnore } from "./orchestrator/apply-ignore.js";
import type { AuditOptions, AuditResult as WorkflowAuditResult } from "./orchestrator/audit.js";
export { AuditOrchestrator, buildAuditContext };

// Core Guards - Each guard specializes in a specific audit category
/** Memory and heap leak detection */
export * from "./core/memory-guard.js";
/** Security headers and vulnerability scanning */
export * from "./core/security-guard.js";
/** Circular dependencies and deprecated API detection */
export * from "./core/dependency-guard.js";
/** Floating promises and async pattern validation */
export * from "./core/async-guard.js";
/** Docker best practices and containerization checks */
export * from "./core/docker-guard.js";
/** Node.js version compatibility and peer dependency validation */
export * from "./core/compatibility-guard.js";

// Performance Auditing Modules
/** Cache performance analysis and optimization */
export * from "./core/performance/auditor.js";
/** Image optimization and size auditing */
export * from "./core/performance/image-guard.js";
/** Network latency measurement and advisory */
export * from "./core/performance/network-latency-advisor.js";
/** HTTP/2, compression, and resource optimization */
export * from "./core/performance/optimizer-engine.js";
/** Render-blocking resource detection */
export * from "./core/performance/render-blocking.js";
/** HTML parsing and scanning utilities */
export * from "./core/performance/html-scanner.js";

// Configuration Validation
/** Configuration file validation and environment checking */
export * from "./core/config-guard.js";

// Security and Quality Rules
/** Bundle size budget enforcement */
export * from "./rules/bundle-budget.js";
/** Cache strategy validation */
export * from "./rules/cache-guard.js";
/** Dead code detection and removal recommendations */
export * from "./rules/dead-code-guard.js";

// Scan layer modules (OSV, Docker, resolution) are exported under the `scan` namespace below.

// Advanced Validation Engines
/** Zod schema validation engine with structured error reporting */
export {
  ZodEngine,
  createZodEngine,
  batchValidateZod,
  composeZodSchemas,
  type ZodValidationResult,
} from "./guard/engines/zod-engine.js";
/** Valibot schema validation engine with structured error reporting */
export {
  ValibotEngine,
  createValibotEngine,
  batchValidateValibot,
  type ValibotValidationResult,
} from "./guard/engines/valibot-engine.js";
/** ArkType schema validation engine with structured error reporting */
export {
  ArktypeEngine,
  createArktypeEngine,
  batchValidateArktype,
  type ArktypeValidationResult,
} from "./guard/engines/arktype-engine.js";
/** Custom validation engine for user-defined validation logic */
export {
  CustomEngine,
  createCustomEngine,
  batchValidateCustom,
  commonValidators,
  type ValidationFn,
  type CustomSchema,
  type CustomValidationResult,
} from "./guard/engines/custom-engine.js";

// Unified validation types (re-export from Zod engine for consistency)
export type { ValidationIssue } from "./guard/engines/zod-engine.js";
// AI-Powered Integration
/** Sensitive data detection (API keys, passwords, tokens): one detector for text, env values and staged diffs */
export {
  detectSecretsInText,
  detectSecretsInEnv,
  assessSecretRisk,
  findSecrets,
  type DetectedSecret,
  type SecretMatch,
  type SecretRisk,
  type SecretType,
  type FindSecretsOptions,
} from "./core/secret-detector.js";
/** Guard that scans added lines (for example the staged diff) for hardcoded secrets */
export * from "./core/secret-guard.js";
export * from "./core/react-guard.js";
/** Guard that finds insecure code patterns (disabled TLS verification, weak signing secrets, eval / shell input, SQL concatenation) */
export * from "./core/security-patterns-guard.js";
/** Opt-in guard that follows request input to SQL text with data-flow analysis */
export * from "./core/sql-injection-guard.js";
/** Git hooks: pre-commit secret scan and opt-in pre-push audit (what `muraqib hook install` manages) */
export { installHooks, uninstallHooks, resolveHooksLocation, type HookOutcome, type HooksLocation, type InstallOptions } from "./hooks/install.js";
/** AI-powered recommendations and issue advisory */
export * from "./ai/advisor.js";
export * from "./ai/safe-metadata.js";
export { analyzeUnknownVariablesWithAi } from "./ai/fallback.js";

// Agent API: structured, deterministic audits for LLM agents / MCP clients
export * from "./agent/index.js";

// CLI and Output Formatting
/** Command-line interface and audit runner */
export * from "./cli/index.js";
/** Result formatters (JSON, console, markdown) */
export * from "./cli/formatters.js";
/** CLI type definitions */
export * from "./cli/types.js";
/** Markdown compliance report (README badge, CI step summary) */
export {
  formatMarkdown,
  renderScorecardMarkdown,
  scorecardFromReport,
  findingsFromReport,
  scoreBadge,
  type ReportFinding,
  type ScorecardReportData,
} from "./cli/scorecard-markdown.js";

/**
 * Initialize Muraqib Core and run the default audit
 *
 * This is a convenience function that sets up the audit framework
 * and performs a full audit scan on the current project.
 *
 * @returns Promise resolving to initialization status
 *
 * @example
 * ```typescript
 * const result = await runAudit({ targetPath: process.cwd(), skipNetwork: true });
 * // { env, images, bundle, network, memory, security, deadCode, ... }
 * ```
 */
export async function runAudit(options: AuditOptions = {}): Promise<WorkflowAuditResult> {
  return runAuditWorkflow(options);
}

/**
 * Run the unified guard orchestrator (class-based guards) and return the aggregated result.
 * It runs the same guards as `muraqib audit` (including the project-wide secret and env-docs
 * guards) and hides the issues of files listed in `.muraqibignore`; `issues` and `summary` are
 * counted after that filter.
 *
 * @example
 * ```typescript
 * const result = await runGuardAudit({ projectRoot: process.cwd() });
 * console.log(result.summary);
 * ```
 */
export async function runGuardAudit(options: { projectRoot?: string; securityUrl?: string } = {}): ReturnType<AuditOrchestrator["execute"]> {
  const root = options.projectRoot ?? process.cwd();
  const orchestrator = new AuditOrchestrator(buildAuditContext(root), {
    projectRoot: root,
    asyncTargetPath: root,
    configProjectRoot: root,
    dependencyTargetPath: root,
    dockerProjectRoot: root,
    imageTargetPath: root,
    deadCodeTargetPath: root,
    secretsProjectRoot: root,
    envDocsProjectRoot: root,
    reactProjectRoot: root,
    securityPatternsProjectRoot: root,
    securityTargetUrl: options.securityUrl,
  });
  const unified = await orchestrator.execute();
  const { results } = applyMuraqibIgnore(root, unified.results);
  // Applied to the sorted list as well (not looked up in `results`), since a suppressed secret is rewritten, not dropped.
  const issues = applyMuraqibIgnore(root, [{ module: "all", status: "ok", issues: unified.issues, message: "", timestamp: 0, duration: 0 }]).results.flatMap((result) => result.issues);
  const count = (severity: string): number => issues.filter((issue) => issue.severity === severity).length;
  const summary = { ...unified.summary, totalIssues: issues.length, critical: count("critical"), errors: count("error"), warnings: count("warning"), info: count("info") };
  return { ...unified, results, issues, summary };
}

// Environment Engine (createEnv / safeCreateEnv / loadEnv / createEnvWithPresets)
export {
  loadEnv,
  type LoadEnvOptions,
  type InferSchema,
  type IntersectExtension,
  type ErrorMessage,
  type CreateEnvOptions,
  createEnv,
  safeCreateEnv,
  createEnvWithPresets,
} from "./env/index.js";

// Package Upgrade Orchestrator (schema migrations + build verification)
export {
  runMuraqibUpgradeOrchestrator,
  SCHEMA_MIGRATIONS_REGISTRY,
  type OrchestratorConfig,
} from "./core/upgrade-orchestrator.js";

// Full audit pipeline (13-module workflow)
export { runAuditWorkflow };
export type { AuditOptions, AuditResult as WorkflowAuditResult, ModuleResult } from "./orchestrator/audit.js";

// Scan layer (OSV, Docker, compatibility, resolution, audit runner) - namespaced to avoid name clashes
export * as scan from "./scan/index.js";

// Documentation Web View (static HTML page / VS Code webview content)
export { getWebviewHtml, createNonce, createMuraqibContent, renderPage } from "./webview/index.js";
export type { PackageInfo, PageContent, TabContent, Block } from "./webview/index.js";
