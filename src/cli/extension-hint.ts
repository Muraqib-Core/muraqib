/**
 * A one-line pointer to the VS Code extension, shown after a text report in a VS Code terminal.
 */
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Marketplace identifier of the Muraqib VS Code extension. */
export const EXTENSION_ID = "muraqib-core.muraqib-vscode";

export interface ExtensionHintContext {
  format: string;
  hasOutputFile: boolean;
  quiet: boolean;
  stdoutIsTTY: boolean;
  env: NodeJS.ProcessEnv;
  /** Folder holding `.vscode` and `.vscode-server`; defaults to the user's home. */
  home?: string | undefined;
}

function isInstalled(home: string): boolean {
  return [".vscode", ".vscode-server"].some((dir) => {
    try {
      return readdirSync(join(home, dir, "extensions")).some((name) => name.startsWith(`${EXTENSION_ID}-`));
    } catch {
      return false; // no such folder: nothing is installed there
    }
  });
}

/**
 * The hint, or `undefined` when it would be noise: outside a VS Code terminal, in CI, for machine-readable
 * or redirected output, in quiet mode, or when the extension is already installed.
 */
export function extensionHint(context: ExtensionHintContext): string | undefined {
  const { env } = context;
  if (context.format !== "text" || context.hasOutputFile || context.quiet || !context.stdoutIsTTY) return undefined;
  if (env["TERM_PROGRAM"] !== "vscode" || (env["CI"] ?? "") !== "") return undefined;
  if (isInstalled(context.home ?? homedir())) return undefined;
  return `💡 Muraqib has a VS Code extension: results in the Problems panel. Install: code --install-extension ${EXTENSION_ID}`;
}
