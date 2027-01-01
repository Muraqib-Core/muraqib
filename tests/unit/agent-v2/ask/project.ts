import { execFileSync } from "node:child_process";
import { symlinkSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { put, tmp } from "../fix/helpers.js";
import type { ChatModel, ChatMessage, ModelTurn } from "../../../../src/agent-v2/ask/types.js";

export interface ProjectOptions {
  /** The `test` script; none when omitted. */
  test?: string;
  /** Adds tsconfig.json and links this repository's TypeScript. */
  typescript?: boolean;
}

/** A committed git project with one floating promise. */
export function gitProject(options: ProjectOptions = {}): string {
  const root = tmp("agent-v2-ask-");
  put(root, "package.json", JSON.stringify({ name: "asktest", version: "1.0.0", ...(options.test === undefined ? {} : { scripts: { test: options.test } }) }));
  put(root, ".gitignore", "node_modules\n");
  put(root, "src/a.ts", "async function f(): Promise<void> {}\nexport async function g(): Promise<void> {\n  f();\n}\n");
  if (options.typescript === true) {
    put(root, "tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "esnext", target: "es2022" }, include: ["src"] }));
    mkdirSync(join(root, "node_modules"), { recursive: true });
    symlinkSync(resolve("node_modules/typescript"), join(root, "node_modules/typescript"), "junction");
  }
  const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "init");
  return root;
}

export function branchOf(root: string): string {
  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, encoding: "utf-8" }).trim();
}

type Step = (history: readonly ChatMessage[]) => ModelTurn;

/** A model that follows a script; after the script it answers with `final`. */
export function scripted(steps: readonly Step[], final = "done"): ChatModel & { seen: ChatMessage[][] } {
  const seen: ChatMessage[][] = [];
  let turn = 0;
  return {
    seen,
    async next(history) {
      seen.push(structuredClone([...history]));
      const step = steps[turn++];
      return step === undefined ? { text: final, calls: [] } : step(history);
    },
  };
}

export function call(name: string, args: unknown = {}): ModelTurn {
  return { text: "", calls: [{ id: `c-${name}`, name, args }] };
}

/** The content of the last tool result in the history. */
export function lastResult(history: readonly ChatMessage[]): Record<string, unknown> {
  const last = history.at(-1);
  if (last?.role !== "tool") throw new Error("no tool result");
  return last.results.at(-1)?.content ?? {};
}

/** Audit, propose the first auto-fixable finding, apply it. */
export const FIX_FIRST: readonly Step[] = [
  () => call("audit"),
  (h) => {
    const findings = lastResult(h).findings as { issueId: string; autoFixable: boolean }[];
    return call("propose_fix", { issueId: findings.find((f) => f.autoFixable)?.issueId });
  },
  (h) => call("apply_fix", { proposalId: lastResult(h).proposalId }),
];
