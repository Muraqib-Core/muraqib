import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXTENSION_ID, extensionHint, type ExtensionHintContext } from "../../../src/cli/extension-hint.js";

describe("extensionHint", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "muraqib-hint-"));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  const context = (overrides: Partial<ExtensionHintContext> = {}): ExtensionHintContext => ({
    format: "text",
    hasOutputFile: false,
    quiet: false,
    stdoutIsTTY: true,
    env: { TERM_PROGRAM: "vscode" },
    home,
    ...overrides,
  });

  it("names the install command in a VS Code terminal", () => {
    expect(extensionHint(context())).toContain(`code --install-extension ${EXTENSION_ID}`);
  });

  it.each([
    { format: "json" },
    { hasOutputFile: true },
    { quiet: true },
    { stdoutIsTTY: false },
    { env: {} },
    { env: { TERM_PROGRAM: "vscode", CI: "true" } },
  ])("stays silent for %o", (overrides) => {
    expect(extensionHint(context(overrides))).toBeUndefined();
  });

  it.each([".vscode", ".vscode-server"])("stays silent when installed under %s", (dir) => {
    mkdirSync(join(home, dir, "extensions", `${EXTENSION_ID}-1.8.0`), { recursive: true });
    expect(extensionHint(context())).toBeUndefined();
  });
});
