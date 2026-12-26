import * as fs from "node:fs";
import * as path from "node:path";
import { globSync } from "glob";
import { parse } from "yaml";
import { stripBom } from "./json-text.js";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readText(file: string): string | undefined {
  try {
    return stripBom(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function parseJson(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Whether a glob can only match below the project. The audited project writes it, and `/**` or `../**` would search the
 * whole machine. Accepts `packages/*`, `./apps/**` and `!packages/old`; rejects `/srv/*`, `C:/x`, `../*` and `a/../../b`.
 */
function staysBelow(pattern: string): boolean {
  const glob = pattern.replace(/^!/, "");
  return !/^(?:[\\/]|[A-Za-z]:)/.test(glob) && !/\.\./.test(glob);
}

/** Workspace globs of a root manifest (`workspaces`) and of `pnpm-workspace.yaml`. */
function workspacePatterns(dir: string): string[] {
  const declared = record(parseJson(readText(path.join(dir, "package.json"))))["workspaces"];
  const nested = record(declared)["packages"];
  const list: unknown[] = [];
  if (Array.isArray(declared)) list.push(...(declared as unknown[]));
  if (Array.isArray(nested)) list.push(...(nested as unknown[]));
  const pnpm = readText(path.join(dir, "pnpm-workspace.yaml"));
  if (pnpm !== undefined) {
    try {
      const packages = record(parse(pnpm))["packages"];
      if (Array.isArray(packages)) list.push(...packages);
    } catch {
      // An unreadable workspace file adds no members.
    }
  }
  return list.filter((p): p is string => typeof p === "string" && staysBelow(p));
}

/** Workspace member directories below `dir`, relative to it, with forward slashes. */
export function workspaceMembers(dir: string): string[] {
  const patterns = workspacePatterns(dir);
  const include = patterns.filter((p) => !p.startsWith("!")).map((p) => `${p.replace(/\/$/, "")}/package.json`);
  if (include.length === 0) return [];
  const exclude = patterns.filter((p) => p.startsWith("!")).map((p) => `${p.slice(1).replace(/\/$/, "")}/**`);
  return globSync(include, { cwd: dir, ignore: ["**/node_modules/**", ...exclude], posix: true })
    .map((file) => path.posix.dirname(file))
    .filter((member) => member !== "." && !member.startsWith(".."))
    .sort();
}
