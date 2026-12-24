import * as fs from "node:fs";
import * as path from "node:path";
import { parseAllDocuments } from "yaml";
import type { DependencyType } from "../../core/findings/finding.js";
import { stripBom } from "../../../shared/json-text.js";
import { workspaceMembers } from "../../../shared/workspaces.js";

/** One exact package version that the project installs. */
export interface LockedPackage {
  name: string;
  version: string;
  /** The `package.json` section of the direct dependency this version was reached from. */
  dependencyType: DependencyType;
  /** Set when a scanned manifest declares the package itself. */
  declaredVersion?: string | undefined;
}

/** A dependency declared by one of the scanned manifests. */
export interface DeclaredDependency {
  name: string;
  range: string;
  type: DependencyType;
  /** Directory of the declaring manifest, relative to the lockfile ("." for the root). */
  importer: string;
}

export interface LockedDependencies {
  /** Lockfile the versions were read from; undefined when there is none. */
  lockfile?: string | undefined;
  packages: LockedPackage[];
  /** Declared dependencies with no knowable exact version. Nothing is guessed for them. */
  unresolved: DeclaredDependency[];
}

interface Node {
  name: string;
  version: string;
  deps: string[];
}

interface Root {
  importer: string;
  name: string;
  key: string;
}

interface Graph {
  nodes: Map<string, Node>;
  roots: Root[];
}

type Manifest = Partial<Record<DependencyType, Record<string, string>>> & { workspaces?: unknown };

const SECTIONS: readonly DependencyType[] = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const LOCKFILES = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock"] as const;
const EXACT_VERSION = /^=?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
/** Declarations that name no registry package, so no advisory can apply to them. */
const LOCAL_SPEC = /^(?:workspace|link|file|portal):/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function readText(file: string): string | undefined {
  try {
    return stripBom(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function readManifest(dir: string): Manifest | undefined {
  const text = readText(path.join(dir, "package.json"));
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? (parsed) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The lockfile that governs `projectPath`: its own, or the one of an ancestor that lists it as a workspace member.
 * The search never leaves the repository (it stops at the directory holding `.git`).
 */
export function findLockfile(projectPath: string): { file: string; dir: string; importer: string } | undefined {
  let dir = projectPath;
  for (;;) {
    const importer = path.relative(dir, projectPath).split(path.sep).join("/") || ".";
    for (const name of LOCKFILES) {
      const file = path.join(dir, name);
      if (fs.existsSync(file) && (importer === "." || workspaceMembers(dir).includes(importer))) {
        return { file, dir, importer };
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir || fs.existsSync(path.join(dir, ".git"))) return undefined;
    dir = parent;
  }
}

/** Name and version of a pnpm snapshot key (`name@1.2.3(peer@1)`, v6 `/name@1.2.3`). */
function splitPnpmKey(key: string): { name: string; version: string } | undefined {
  const bare = key.replace(/^\//, "").replace(/\(.*$/, "");
  const at = bare.indexOf("@", 1);
  return at === -1 ? undefined : { name: bare.slice(0, at), version: bare.slice(at + 1) };
}

/** The snapshot key a pnpm dependency value points to; aliases carry their own name. */
function pnpmTarget(name: string, value: string): string {
  const version = value.replace(/^\//, "");
  return version.indexOf("@", 1) !== -1 && !/^\d/.test(version) ? version : `${name}@${version}`;
}

/** Every `name: value` pair of the given dependency sections of one lockfile entry. */
function sectionEntries(entry: unknown, sections: readonly string[]): Array<[string, unknown]> {
  return sections.flatMap((section) => Object.entries(record(record(entry)[section])));
}

function addPnpmSnapshots(graph: Graph, snapshots: Record<string, unknown>): void {
  for (const [rawKey, entry] of Object.entries(snapshots)) {
    const id = splitPnpmKey(rawKey);
    if (id === undefined) continue;
    const deps = sectionEntries(entry, ["dependencies", "optionalDependencies"]).flatMap(([name, value]) =>
      typeof value === "string" ? [pnpmTarget(name, value)] : []
    );
    graph.nodes.set(rawKey.replace(/^\//, ""), { ...id, deps });
  }
}

function addPnpmImporter(graph: Graph, importer: string, sections: unknown): void {
  for (const [name, entry] of sectionEntries(sections, SECTIONS)) {
    const value = isRecord(entry) ? entry["version"] : entry;
    if (typeof value === "string" && !LOCAL_SPEC.test(value)) {
      graph.roots.push({ importer, name, key: pnpmTarget(name, value) });
    }
  }
}

function pnpmGraph(content: string): Graph {
  const graph: Graph = { nodes: new Map(), roots: [] };
  for (const document of parseAllDocuments(content)) {
    const doc = record(document.toJS());
    addPnpmSnapshots(graph, record(doc["snapshots"] ?? doc["packages"]));
    // Lockfiles of a single project older than v9 keep the sections at the top level.
    const importers = isRecord(doc["importers"]) ? doc["importers"] : { ".": doc };
    for (const [importer, sections] of Object.entries(importers)) addPnpmImporter(graph, importer, sections);
  }
  return graph;
}

/** Node resolution inside `package-lock.json`: the nearest `node_modules/<name>` going up from `from`. */
function npmResolve(packages: Record<string, unknown>, from: string, name: string): string | undefined {
  const segments = from === "" ? [] : from.split("/");
  for (let length = segments.length; length >= 0; length -= 1) {
    const base = segments.slice(0, length).join("/");
    const key = base === "" ? `node_modules/${name}` : `${base}/node_modules/${name}`;
    if (isRecord(packages[key])) return key;
  }
  return undefined;
}

/** `lockfileVersion` 1 is a tree of `dependencies`; it has no workspaces. */
function npmLegacyGraph(dependencies: unknown): Graph {
  const graph: Graph = { nodes: new Map(), roots: [] };
  const walk = (deps: unknown, prefix: string): void => {
    for (const [name, entry] of Object.entries(record(deps))) {
      const version = record(entry)["version"];
      const key = `${prefix}${name}`;
      if (typeof version === "string") {
        graph.nodes.set(key, { name, version, deps: [] });
        graph.roots.push({ importer: ".", name: prefix === "" ? name : "", key });
      }
      walk(record(entry)["dependencies"], `${key}>`);
    }
  };
  walk(dependencies, "");
  return graph;
}

function npmGraph(content: string): Graph {
  const graph: Graph = { nodes: new Map(), roots: [] };
  const lock = record(JSON.parse(content));
  const packages = lock["packages"];
  if (!isRecord(packages)) return npmLegacyGraph(lock["dependencies"]);
  for (const [key, value] of Object.entries(packages)) {
    const entry = record(value);
    if (entry["link"] === true) continue;
    const importer = !key.includes("node_modules/");
    const deps: string[] = [];
    for (const section of SECTIONS) {
      if (!importer && section === "devDependencies") continue;
      for (const name of Object.keys(record(entry[section]))) {
        const target = npmResolve(packages, key, name);
        if (target === undefined || record(packages[target])["link"] === true) continue;
        if (importer) graph.roots.push({ importer: key || ".", name, key: target });
        else deps.push(target);
      }
    }
    if (importer || typeof entry["version"] !== "string") continue;
    const derived = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const name = typeof entry["name"] === "string" ? entry["name"] : derived;
    graph.nodes.set(key, { name, version: entry["version"], deps });
  }
  return graph;
}

function unquote(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

interface YarnEntries {
  nodes: Map<string, Node>;
  byDescriptor: Map<string, string>;
  /** `name@range` descriptors each entry depends on. */
  requested: Map<string, string[]>;
}

/** The entry a `version` line opens, recorded under all descriptors of its header; undefined for a workspace. */
function addYarnEntry(entries: YarnEntries, descriptors: string[], version: string): string | undefined {
  const first = descriptors[0] ?? "";
  const at = first.indexOf("@", 1);
  if (at === -1 || version.startsWith("0.0.0-use.local")) return undefined;
  const alias = /^npm:(@?[^@]+)@/.exec(first.slice(at + 1))?.[1];
  entries.nodes.set(first, { name: alias ?? first.slice(0, at), version, deps: [] });
  for (const descriptor of descriptors) entries.byDescriptor.set(descriptor, first);
  return first;
}

function addYarnRequest(entries: YarnEntries, key: string, line: string): void {
  const dep = /^ {4}("[^"]+"|'[^']+'|[^\s:]+):?\s+(.+)$/.exec(line);
  if (dep === null) return;
  const wanted = entries.requested.get(key) ?? [];
  wanted.push(`${unquote(dep[1] ?? "")}@${unquote(dep[2] ?? "")}`);
  entries.requested.set(key, wanted);
}

/** `yarn.lock`, classic and berry. */
function parseYarnLock(content: string): YarnEntries {
  const entries: YarnEntries = { nodes: new Map(), byDescriptor: new Map(), requested: new Map() };
  let descriptors: string[] = [];
  let key: string | undefined;
  let inDeps = false;
  for (const line of content.split(/\r?\n/)) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      key = undefined;
      descriptors = line.startsWith("__metadata") ? [] : unquote(line.trimEnd().replace(/:$/, "")).split(",").map(unquote);
      continue;
    }
    const version = /^ {2}version:?\s+["']?([^"'\s]+)/.exec(line)?.[1];
    if (version !== undefined) key = addYarnEntry(entries, descriptors, version);
    else if (/^ {2}\S/.test(line)) inDeps = /^ {2}(?:dependencies|optionalDependencies):\s*$/.test(line);
    else if (inDeps && key !== undefined) addYarnRequest(entries, key, line);
  }
  return entries;
}

function yarnGraph(content: string, manifests: DeclaredDependency[]): Graph {
  const { nodes, byDescriptor, requested } = parseYarnLock(content);
  const select = (descriptor: string): string | undefined =>
    byDescriptor.get(descriptor) ?? byDescriptor.get(descriptor.replace(/^(@?[^@]+)@/, "$1@npm:"));
  for (const [from, wanted] of requested) {
    const node = nodes.get(from);
    if (node) node.deps = wanted.map(select).filter((k): k is string => k !== undefined);
  }
  const roots = manifests.flatMap((declared) => {
    const key = select(`${declared.name}@${declared.range}`);
    return key === undefined ? [] : [{ importer: declared.importer, name: declared.name, key }];
  });
  return { nodes, roots };
}

function readGraph(file: string, manifests: DeclaredDependency[]): Graph {
  const empty: Graph = { nodes: new Map(), roots: [] };
  const content = readText(file);
  if (content === undefined) return empty;
  const name = path.basename(file);
  try {
    if (name === "pnpm-lock.yaml") return pnpmGraph(content);
    return name === "package-lock.json" ? npmGraph(content) : yarnGraph(content, manifests);
  } catch {
    return empty;
  }
}

function declaredIn(manifest: Manifest, importer: string): DeclaredDependency[] {
  const seen = new Set<string>();
  const declared: DeclaredDependency[] = [];
  for (const type of SECTIONS) {
    for (const [name, range] of Object.entries(record(manifest[type]))) {
      if (seen.has(name) || typeof range !== "string") continue;
      seen.add(name);
      declared.push({ name, range, type, importer });
    }
  }
  return declared;
}

/** The version installed in `node_modules`, looking up the tree as Node does (workspaces hoist). */
function installedVersion(fromDir: string, stopDir: string, name: string): string | undefined {
  let dir = fromDir;
  for (;;) {
    const manifest = readManifest(path.join(dir, "node_modules", name)) as { version?: unknown } | undefined;
    if (manifest !== undefined) return typeof manifest.version === "string" ? manifest.version : undefined;
    if (dir === stopDir || path.dirname(dir) === dir) return undefined;
    dir = path.dirname(dir);
  }
}

/** The root manifest and every workspace member, keyed by their directory relative to the lockfile. */
function declaredDependencies(root: string, prefix: string, overrides: Manifest): DeclaredDependency[] {
  const manifests = declaredIn({ ...readManifest(root), ...overrides }, prefix);
  for (const member of workspaceMembers(root)) {
    const manifest = readManifest(path.join(root, member));
    if (manifest) manifests.push(...declaredIn(manifest, prefix === "." ? member : `${prefix}/${member}`));
  }
  return manifests;
}

/** Adds the packages the manifests declare and returns the declarations without a knowable version. */
function addDirect(
  packages: Map<string, LockedPackage>,
  graph: Graph,
  manifests: DeclaredDependency[],
  lockDir: string
): DeclaredDependency[] {
  const locked = new Map(graph.roots.map((r) => [`${r.importer}\n${r.name}`, r.key]));
  const unresolved: DeclaredDependency[] = [];
  for (const declared of manifests) {
    if (LOCAL_SPEC.test(declared.range)) continue;
    const key = locked.get(`${declared.importer}\n${declared.name}`);
    const node = key === undefined ? undefined : graph.nodes.get(key);
    const version =
      node?.version ??
      installedVersion(path.join(lockDir, declared.importer), lockDir, declared.name) ??
      EXACT_VERSION.exec(declared.range)?.[1];
    if (version === undefined || !EXACT_VERSION.test(version)) {
      unresolved.push(declared);
      continue;
    }
    const name = node?.name ?? declared.name;
    const id = `${name}@${version}`;
    if (!packages.has(id)) packages.set(id, { name, version, dependencyType: declared.type, declaredVersion: declared.range });
  }
  return unresolved;
}

/** Adds everything reachable from `start` that no earlier root reached. */
function addReachable(
  packages: Map<string, LockedPackage>,
  graph: Graph,
  start: string,
  dependencyType: DependencyType,
  visited: Set<string>
): void {
  const queue = [start];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    const node = graph.nodes.get(key);
    if (!node || visited.has(key)) continue;
    visited.add(key);
    const id = `${node.name}@${node.version}`;
    if (!packages.has(id) && EXACT_VERSION.test(node.version)) {
      packages.set(id, { name: node.name, version: node.version, dependencyType });
    }
    queue.push(...node.deps);
  }
}

/**
 * Exact versions of everything the project installs, direct and transitive, including workspace members.
 * Lockfile first, then `node_modules`, then an exact declaration; a range alone is reported as unresolved.
 *
 * @param projectPath - Directory with the `package.json` being audited
 * @param overrides - Sections to use for the root manifest instead of the file's
 * @returns Resolved packages and the declarations that could not be resolved
 */
export function resolveLockedDependencies(projectPath: string, overrides: Manifest = {}): LockedDependencies {
  const root = path.resolve(projectPath);
  const found = findLockfile(root);
  const lockDir = found?.dir ?? root;
  const prefix = found?.importer ?? ".";

  const manifests = declaredDependencies(root, prefix, overrides);
  const graph: Graph = found ? readGraph(found.file, manifests) : { nodes: new Map(), roots: [] };
  const packages = new Map<string, LockedPackage>();
  const unresolved = addDirect(packages, graph, manifests, lockDir);

  // At the lockfile's own directory every importer counts; in a member, only its own.
  const scope = new Set(manifests.map((m) => m.importer));
  const types = new Map(manifests.map((m) => [`${m.importer}\n${m.name}`, m.type]));
  const typeOf = (r: Root): DependencyType => types.get(`${r.importer}\n${r.name}`) ?? "dependencies";
  const roots = graph.roots.filter((r) => prefix === "." || scope.has(r.importer));
  // Production roots first, so a package shared with development tools keeps the stricter type.
  const visited = new Set<string>();
  for (const start of [...roots].sort((a, b) => SECTIONS.indexOf(typeOf(a)) - SECTIONS.indexOf(typeOf(b)))) {
    addReachable(packages, graph, start.key, typeOf(start), visited);
  }

  return { lockfile: found?.file, packages: [...packages.values()], unresolved };
}
