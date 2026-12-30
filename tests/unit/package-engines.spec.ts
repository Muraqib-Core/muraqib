import { describe, expect, test } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

interface Manifest {
  engines?: { node?: string };
  dependencies?: Record<string, string>;
}

const read = (folder: string): Manifest => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as Manifest;

/** The folder Node would load `name` from, for a package installed at `from`. */
function installedAt(name: string, from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dir === root) throw new Error(`${name} is not installed`);
  }
}

// yarn refuses to install a package whose `engines` exclude the running Node, so a promise in our own `engines`
// is only true when every runtime dependency accepts the oldest Node we name.
describe("runtime dependencies", () => {
  test("all accept the oldest supported Node", () => {
    const oldest = semver.minVersion(read(root).engines?.node ?? "")?.version ?? "";
    expect(oldest).not.toBe("");
    const seen = new Set<string>();
    const rejecting: string[] = [];
    const queue: string[] = [root];
    for (let folder = queue.pop(); folder !== undefined; folder = queue.pop()) {
      const manifest = read(folder);
      for (const name of Object.keys(manifest.dependencies ?? {})) {
        const at = installedAt(name, folder);
        if (seen.has(at)) continue;
        seen.add(at);
        queue.push(at);
        const range = read(at).engines?.node;
        if (range !== undefined && !semver.satisfies(oldest, range)) rejecting.push(`${name} needs node ${range}`);
      }
    }
    expect(rejecting).toEqual([]);
  });
});
