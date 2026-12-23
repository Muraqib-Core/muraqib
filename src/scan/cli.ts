import { escapeControls } from "../utils/safe-output.js";
import { parseArgs } from "node:util";
import { createProjectContext } from "./core/context/project-context.js";
import { renderFindings } from "./cli/renderers/finding-renderer.js";
import { runResolveWorkflow } from "./cli/resolve-workflow.js";
import { DockerImageScanner } from "./scanners/docker/image-engine.js";
import { DockerRuntimeScanner } from "./scanners/docker/runtime-engine.js";
import { installAsciiOutput } from "../shared/ascii.js";
import { isMainModule } from "../shared/paths.js";
import type { ScanResult } from "./core/contracts/scanner-engine.js";
import { EXIT_USAGE, UsageError, usageMessage } from "../shared/usage-error.js";

const SCAN_COMMANDS = new Set(["resolve", "image", "runtime"]);

const SCAN_OPTIONS = {
  json: { type: "boolean" },
  image: { type: "string" },
  container: { type: "string" },
  // Accepted for flag parity with `audit --osv`; resolve always queries OSV.
  osv: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;
type ScanOptions = typeof SCAN_OPTIONS;

function renderTargetScan(result: ScanResult, json: boolean): number {
  const exitCode = result.status === "success" ? (result.findings.some(f => f.level === "high" || f.level === "critical") ? 1 : 0) : 3;
  if (json) {
    console.log(JSON.stringify({ schemaVersion: "2.0", status: exitCode === 3 ? "error" : exitCode === 1 ? "failed" : "passed", exitCode, scannerCoverage: [{ scanner: result.scanner, status: result.status, scannedInputs: result.scannedInputs ?? [], skippedInputs: result.skippedInputs ?? [], diagnostics: result.diagnostics ?? [] }], findings: result.findings }, null, 2));
  } else {
    renderFindings(result.findings);
    console.log(`${result.scanner}: ${result.status}`);
    for (const diagnostic of result.diagnostics ?? []) console.log(`  ${escapeControls(diagnostic)}`);
  }
  return exitCode;
}

/** Parses the scan-layer arguments; an unknown option or a stray word is a usage error (exit 2), not a crash. */
function parseScanArgs(argv: string[]): ReturnType<typeof parseArgs<{ options: ScanOptions; allowPositionals: true }>> {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: SCAN_OPTIONS, allowPositionals: true, strict: true });
  } catch (error: unknown) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (!code.startsWith("ERR_PARSE_ARGS_")) throw error;
    const named = /^(Unknown option|Option) '([^']+)'/.exec(error instanceof Error ? error.message : "");
    if (named?.[1] === "Unknown option") throw new UsageError(usageMessage(`Unknown argument: ${named[2] ?? ""}`));
    throw new UsageError(usageMessage(error instanceof Error ? (error.message.split(". ")[0] ?? error.message) : String(error)));
  }
  const stray = parsed.positionals[1];
  if (stray !== undefined) throw new UsageError(usageMessage(`Unknown command: ${stray}`));
  return parsed;
}

/**
 * Scan-layer subcommands (`resolve`, `image`, `runtime`).
 * The `audit` command lives in the primary CLI (`src/cli/index.ts`), which delegates here.
 */
export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  installAsciiOutput(argv);
  const { values, positionals } = parseScanArgs(argv);

  const command = positionals[0];
  const isJson = Boolean(values.json);

  if (values.help) {
    console.log(`Muraqib scan commands

Usage:
  muraqib resolve [--osv]
  muraqib image --image <local-image> [--json]
  muraqib runtime --container <running-container> [--json]

Options:
      --json      Machine-readable output
      --image     Select an existing local Docker image for explicit Trivy analysis
      --container Select a container for read-only runtime inspection
      --osv       Accepted by resolve for parity with audit (resolve always uses OSV data)
  -h, --help      Show this help

Run \`muraqib --help\` for the audit command.`);
    return;
  }

  if (command === undefined || !SCAN_COMMANDS.has(command)) {
    throw new Error(`Unknown command '${command ?? ""}'. Use --help for usage.`);
  }

  if (command === "image") {
    if (typeof values.image !== "string") throw new Error("Specify --image with an existing local image.");
    process.exitCode = renderTargetScan(await new DockerImageScanner().scan(values.image), isJson);
    return;
  }
  if (command === "runtime") {
    if (typeof values.container !== "string") throw new Error("Specify --container for read-only inspection.");
    process.exitCode = renderTargetScan(await new DockerRuntimeScanner().scan(values.container), isJson);
    return;
  }

  await runResolveWorkflow(createProjectContext(process.cwd()));
}

const isMain = isMainModule(import.meta.url, process.argv[1]);
if (isMain) {
  main().catch((err) => {
    if (err instanceof UsageError) {
      console.error(err.message);
      process.exitCode = EXIT_USAGE;
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Muraqib could not start: ${escapeControls(message)}`);
    process.exitCode = 3;
  });
}
