/**
 * Example: Running Muraqib audits with progress indicators and metrics collection
 *
 * This example demonstrates:
 * - Using progress indicators for visual feedback
 * - Collecting and displaying performance metrics
 * - Handling audit results
 */

import { performConfigAudit, type ConfigAuditResult } from "../src/core/config-guard.js";
import { performMemoryAudit, type MemoryAuditResult } from "../src/core/memory-guard.js";

// ─────────────────────────────────────────────────────────────────────────
// Self-contained progress + metrics helpers (previously src/shared/progress,
// removed from the library because nothing in src/ used it).
// ─────────────────────────────────────────────────────────────────────────

interface AuditMetrics {
  moduleName: string;
  duration: number;
  filesScanned?: number | undefined;
  itemsFound?: number | undefined;
}

class SimpleProgress {
  private readonly startTime = Date.now();

  constructor(
    private readonly title: string,
    private readonly silent = false
  ) {}

  start(): void {
    if (!this.silent) console.log(`⏳ ${this.title}...`);
  }

  succeed(message?: string, fileCount?: number): void {
    if (this.silent) return;
    const countStr = fileCount !== undefined ? ` (${fileCount} files scanned)` : "";
    console.log(`✅ ${message ?? "Done"}${countStr} [${this.elapsedSeconds()}s]\n`);
  }

  fail(error: string): void {
    if (this.silent) return;
    console.log(`❌ ${error} [${this.elapsedSeconds()}s]\n`);
  }

  private elapsedSeconds(): string {
    return ((Date.now() - this.startTime) / 1000).toFixed(1);
  }
}

function createProgress(title: string, silent = false): SimpleProgress {
  return new SimpleProgress(title, silent);
}

class MetricsCollector {
  private readonly metrics: AuditMetrics[] = [];

  constructor(private readonly silent = false) {}

  record(moduleName: string, duration: number, filesScanned?: number, itemsFound?: number): void {
    this.metrics.push({ moduleName, duration, filesScanned, itemsFound });
  }

  printSummary(): void {
    if (this.silent || this.metrics.length === 0) return;

    console.log("\n📊 Audit Performance Metrics:");
    console.log("────────────────────────────");

    let totalTime = 0;
    let totalFiles = 0;

    for (const m of this.metrics) {
      totalTime += m.duration;
      const fileStr = m.filesScanned !== undefined ? ` | ${m.filesScanned} files` : "";
      const itemStr = m.itemsFound !== undefined ? ` | ${m.itemsFound} found` : "";
      console.log(`  ${m.moduleName.padEnd(20)} ${(m.duration / 1000).toFixed(2)}s${fileStr}${itemStr}`);
      totalFiles += m.filesScanned ?? 0;
    }

    console.log("────────────────────────────");
    console.log(`  Total Time: ${(totalTime / 1000).toFixed(2)}s`);
    if (totalFiles > 0) console.log(`  Total Files: ${totalFiles}`);
    console.log("");
  }

  getMetrics(): AuditMetrics[] {
    return [...this.metrics];
  }
}

async function auditProjectWithMetrics(projectPath: string): Promise<{
  success: boolean;
  results: { config: ConfigAuditResult; memory: MemoryAuditResult };
  metrics: AuditMetrics[];
}> {
  console.log("🚀 Starting Muraqib audit with progress indicators...\n");

  const metrics = new MetricsCollector(false); // false = show output
  const startTotal = Date.now();

  // ─────────────────────────────────────────────────────────────────────────
  // 1. Config Audit
  // ─────────────────────────────────────────────────────────────────────────
  const configProgress = createProgress("🔧 Config & Security Audit", false);
  configProgress.start();

  const configStart = Date.now();
  const configResult = performConfigAudit(projectPath);
  const configDuration = Date.now() - configStart;

  if (configResult.isHealthy) {
    configProgress.succeed("Configuration is secure", configResult.configFiles.found.length);
  } else {
    configProgress.fail("Configuration issues found");
    console.log("\nFound issues:");
    configResult.reports.forEach((report: string) => {
      console.log(`  ⚠️  ${report}`);
    });
  }

  metrics.record(
    "Config Audit",
    configDuration,
    configResult.configFiles.found.length, // config files found
    configResult.issues.length
  );

  // ─────────────────────────────────────────────────────────────────────────
  // 2. Memory Audit
  // ─────────────────────────────────────────────────────────────────────────
  const memProgress = createProgress("💾 Memory & Heap Audit", false);
  memProgress.start();

  const memStart = Date.now();
  const memResult = performMemoryAudit();
  const memDuration = Date.now() - memStart;

  if (memResult.isOptimized) {
    memProgress.succeed("Memory usage is optimal");
  } else {
    memProgress.fail("Memory optimization issues found");
    console.log("\nFound issues:");
    memResult.reports.forEach((report: string) => {
      console.log(`  ⚠️  ${report}`);
    });
  }

  metrics.record("Memory Audit", memDuration, 1, memResult.reports.length);

  // ─────────────────────────────────────────────────────────────────────────
  // 3. Print Summary
  // ─────────────────────────────────────────────────────────────────────────
  const totalDuration = Date.now() - startTotal;

  console.log("\n" + "─".repeat(60));
  console.log("📊 AUDIT SUMMARY");
  console.log("─".repeat(60));

  // Show results
  console.log("\nResults:");
  console.log(`  Config Audit:  ${configResult.isHealthy ? "✅ PASS" : "❌ FAIL"}`);
  console.log(`  Memory Audit:  ${memResult.isOptimized ? "✅ PASS" : "❌ FAIL"}`);

  // Show metrics
  metrics.printSummary();

  // Overall status
  const allPassed = configResult.isHealthy && memResult.isOptimized;
  console.log(`\n${allPassed ? "✅" : "⚠️"} Overall: ${allPassed ? "HEALTHY" : "NEEDS ATTENTION"}`);
  console.log(`⏱️  Total time: ${(totalDuration / 1000).toFixed(2)}s\n`);

  return {
    success: allPassed,
    results: { config: configResult, memory: memResult },
    metrics: metrics.getMetrics(),
  };
}

// ─────────────────────────────────────────────────────────────────────────
// Example with error handling
// ─────────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  try {
    // Use current directory or pass custom path
    const projectPath = process.argv[2] ?? "./";

    const auditResults = await auditProjectWithMetrics(projectPath);

    if (!auditResults.success) {
      console.log("⚠️  Some audits require attention. Review the issues above.\n");
      process.exit(1);
    }

    console.log("✅ All audits passed! Your project is healthy.\n");
    process.exit(0);
  } catch (error) {
    console.error("❌ Audit failed with error:", error);
    process.exit(1);
  }
}

// Run if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}

export { auditProjectWithMetrics };
