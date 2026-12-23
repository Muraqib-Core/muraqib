import { readFileSync } from "node:fs";
import { resolveInside } from "../fix/project-copy.js";
import type { FileEdit } from "../fix/types.js";
import { replacementProblem } from "./guardrails.js";
import { unmaskLine } from "./mask.js";
import type { Spot } from "./payload.js";

/** A model's edits, ready to apply, and what was left out with the reason. */
export interface ParsedEdits {
  edits: FileEdit[];
  /** Number of line edits that passed every guardrail. */
  accepted: number;
  discarded: string[];
}

interface RawEdit {
  file: string;
  line: number;
  replacement: string;
}

function rawEditsOf(text: string): RawEdit[] | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return undefined;
  }
  const list = typeof data === "object" && data !== null ? (data as { edits?: unknown }).edits : undefined;
  if (!Array.isArray(list)) return undefined;
  const out: RawEdit[] = [];
  for (const item of list as unknown[]) {
    if (typeof item !== "object" || item === null) continue;
    const { file, line, replacement } = item as { file?: unknown; line?: unknown; replacement?: unknown };
    if (typeof file === "string" && typeof line === "number" && Number.isInteger(line) && typeof replacement === "string") out.push({ file, line, replacement });
  }
  return out;
}

/**
 * Turns the model's reply into file edits. Only a line that was sent (same file, same line number) can be replaced; every
 * replacement passes {@link replacementProblem} and keeps every
 * token (see {@link unmaskLine}); the file's line must still be what was sent; the line ending (CRLF or
 * LF) of the file is kept. Anything else is discarded with its reason.
 *
 * @param reply - Raw model text
 * @param spots - What was sent
 * @param root - Project folder holding the code
 */
export function parseEdits(reply: string, spots: readonly Spot[], root: string): ParsedEdits {
  const raw = rawEditsOf(reply);
  if (raw === undefined) return { edits: [], accepted: 0, discarded: ["the reply was not the JSON that was asked for"] };
  const discarded: string[] = [];
  const byFile = new Map<string, Map<number, string>>();
  for (const edit of raw) {
    const spot = spots.find((s) => s.file === edit.file && s.line === edit.line);
    if (spot === undefined) {
      discarded.push(`${edit.file}:${edit.line}: not a line that was sent`);
      continue;
    }
    // The guardrails judge what the model saw and wrote; the hidden text is put back only afterwards.
    const problem = replacementProblem(spot.masked, edit.replacement);
    if (problem !== undefined) {
      discarded.push(`${edit.file}:${edit.line}: ${problem}`);
      continue;
    }
    const restored = unmaskLine(spot.masked, edit.replacement, spot.tokens);
    if (restored === undefined) {
      discarded.push(`${edit.file}:${edit.line}: the replacement changes a hidden literal or comment token`);
      continue;
    }
    byFile.set(edit.file, (byFile.get(edit.file) ?? new Map<number, string>()).set(edit.line, restored));
  }
  const edits: FileEdit[] = [];
  let accepted = 0;
  for (const [file, changes] of byFile) {
    let source: string;
    try {
      source = readFileSync(resolveInside(root, file), "utf-8");
    } catch {
      discarded.push(`${file}: cannot be read (missing, or reached through a symbolic link)`);
      continue;
    }
    const lines = source.split("\n");
    let changed = 0;
    for (const [line, replacement] of changes) {
      const current = lines[line - 1];
      const spot = spots.find((s) => s.file === file && s.line === line);
      if (current === undefined || spot === undefined || current.replace(/\r$/, "") !== spot.original) {
        discarded.push(`${file}:${line}: the file changed since the line was sent`);
        continue;
      }
      lines[line - 1] = current.endsWith("\r") ? `${replacement}\r` : replacement;
      accepted += 1;
      changed += 1;
    }
    if (changed > 0) edits.push({ file, content: lines.join("\n") });
  }
  return { edits, accepted, discarded };
}
