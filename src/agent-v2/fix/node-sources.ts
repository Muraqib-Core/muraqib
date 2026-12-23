/**
 * Where a project itself says which Node.js versions it runs on: version files, Dockerfiles, compose files and CI
 * configuration. `engines.node` must be derived from these and never contradict them (see `engines-range.ts`).
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { stripBom } from "../../shared/json-text.js";
import { linkRefusal } from "./project-copy.js";

/** A declared version; a missing `minor`/`patch` means "the newest of that line" (`node:12`). */
export interface NodeVersion {
  major: number;
  minor?: number | undefined;
  patch?: number | undefined;
}

/** `floating` follows the newest release (`latest`, `lts/*`) and sets no minimum; `unknown` cannot be read at all. */
export type DeclaredNode = NodeVersion | "floating" | "unknown";

/** The kind of file a declaration comes from; declarations of different kinds are compared with each other. */
export type NodeSourceKind = ".nvmrc" | ".node-version" | ".tool-versions" | "volta" | "Dockerfile" | "compose" | "CI";

export interface NodeDeclaration {
  kind: NodeSourceKind;
  file: string;
  /** As written (`node:12-alpine`, `14.x`). */
  text: string;
  version: DeclaredNode;
}

/** LTS codenames, which `.nvmrc` files and Docker tags may use instead of a number. */
const CODENAMES: Readonly<Record<string, number>> = { argon: 4, boron: 6, carbon: 8, dubnium: 10, erbium: 12, fermium: 14, gallium: 16, hydrogen: 18, iron: 20, jod: 22, krypton: 24 };
const FLOATING = /^(?:latest|current|node|stable|lts|lts\/\*|\*)$/i;
/** Docker tags that name only a base image, so the Node.js version is the newest one. */
const VARIANT_ONLY = /^(?:alpine[\d.]*|slim|buster|bullseye|bookworm|trixie|stretch|jessie)$/i;
const NUMBERED = /^[v=^~]?\s*(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/i;

const part = (text: string | undefined): number | undefined => (text === undefined || !/^\d+$/.test(text) ? undefined : Number(text));

/**
 * Reads one version as version files, CI matrices and image tags write it (`v18.17.0`, `14.x`, `lts/hydrogen`, `lts/*`).
 *
 * @param text - The written version
 * @returns The version, `floating`, or `unknown`
 */
export function readNodeVersion(text: string): DeclaredNode {
  const value = text.trim().replace(/^>=\s*/, "");
  if (FLOATING.test(value)) return "floating";
  const codename = CODENAMES[value.toLowerCase().replace(/^lts\//, "")];
  if (codename !== undefined) return { major: codename };
  const match = NUMBERED.exec(value);
  if (match?.[1] === undefined) return "unknown";
  return { major: Number(match[1]), minor: part(match[2]), patch: part(match[3]) };
}

const declare = (kind: NodeSourceKind, file: string, text: string, version = readNodeVersion(text)): NodeDeclaration => ({ kind, file, text, version });

/** The Node.js version of an image reference, or undefined when the image is not a Node.js image. */
function imageDeclaration(kind: NodeSourceKind, file: string, image: string): NodeDeclaration | undefined {
  const distroless = /distroless\/nodejs(\d+)/.exec(image);
  if (distroless?.[1] !== undefined) return declare(kind, file, image, { major: Number(distroless[1]) });
  if (image.includes("$")) return /node/i.test(image) ? declare(kind, file, image, "unknown") : undefined;
  const match = /^(?:(?:docker\.io\/)?(?:library\/)?|public\.ecr\.aws\/docker\/library\/|cimg\/|circleci\/)node(?::([\w.-]+))?(@sha256:\w+)?$/.exec(image);
  if (match === null) return undefined;
  const [, tag, digest] = match;
  if (tag === undefined) return declare(kind, file, image, digest === undefined ? "floating" : "unknown");
  const head = tag.split("-")[0] ?? tag;
  return declare(kind, file, image, VARIANT_ONLY.test(head) ? "floating" : readNodeVersion(head));
}

/** Every `FROM` of a Dockerfile, with `ARG` defaults filled in. */
function dockerDeclarations(file: string, source: string): NodeDeclaration[] {
  const args = new Map<string, string>();
  const found: NodeDeclaration[] = [];
  for (const line of source.split(/\r?\n/)) {
    const arg = /^\s*ARG\s+(\w+)=["']?([^\s"']*)/i.exec(line);
    if (arg?.[1] !== undefined && arg[2] !== undefined) args.set(arg[1], arg[2]);
    const from = /^\s*FROM\s+(?:--\S+\s+)*(\S+)/i.exec(line)?.[1];
    if (from === undefined) continue;
    const image = from.replace(/\$\{?(\w+)(?::-([^}]*))?\}?/g, (all, name: string, fallback: string | undefined) => args.get(name) ?? fallback ?? all);
    const declaration = imageDeclaration("Dockerfile", file, image);
    if (declaration !== undefined) found.push(declaration);
  }
  return found;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const list = (value: unknown): unknown[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** Values of `${{ matrix.name }}` in one job: the axis itself plus `include` entries. */
function matrixValues(job: Record<string, unknown>, name: string): unknown[] {
  const matrix = record(record(job["strategy"])["matrix"]);
  return [...list(matrix[name]), ...list(matrix["include"]).flatMap((entry) => list(record(entry)[name]))];
}

function workflowValue(file: string, job: Record<string, unknown>, value: unknown): NodeDeclaration[] {
  if (typeof value !== "string") return list(value).flatMap((v) => workflowValue(file, job, v));
  if (value.trim() === "") return [];
  const reference = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(value.trim())?.[1];
  if (reference === undefined) return [declare("CI", file, value)];
  const values = matrixValues(job, reference).filter((v): v is string => typeof v === "string" && !v.includes("${{"));
  return values.length === 0 ? [declare("CI", file, value, "unknown")] : values.map((v) => declare("CI", file, v));
}

/** The `node-version` inputs and Node.js job containers of a GitHub workflow. */
function workflowDeclarations(file: string, document: unknown): NodeDeclaration[] {
  return Object.values(record(record(document)["jobs"])).flatMap((entry) => {
    const job = record(entry);
    const inputs = [job, ...list(job["steps"])].map((step) => record(record(step)["with"]));
    const versions = inputs.flatMap((input) => workflowValue(file, job, input["node-version"]));
    const otherFiles = inputs.flatMap((input) => list(input["node-version-file"])).filter((f) => !/(^|\/)(?:\.nvmrc|\.node-version|package\.json)$/.test(String(f)));
    const container = job["container"];
    const image = typeof container === "string" ? container : record(container)["image"];
    const inContainer = typeof image === "string" ? imageDeclaration("CI", file, image) : undefined;
    return [...versions, ...otherFiles.map((f) => declare("CI", file, `node-version-file: ${String(f)}`, "unknown")), ...(inContainer === undefined ? [] : [inContainer])];
  });
}

/** Every `image:` anywhere in a compose, GitLab or CircleCI file that is a Node.js image. */
function imageDeclarations(kind: NodeSourceKind, file: string, node: unknown, depth = 0): NodeDeclaration[] {
  if (depth > 8) return [];
  if (Array.isArray(node)) return node.flatMap((n) => imageDeclarations(kind, file, n, depth + 1));
  return Object.entries(record(node)).flatMap(([key, value]) => {
    const image = key !== "image" ? undefined : typeof value === "string" ? value : record(value)["name"];
    const own = typeof image === "string" ? imageDeclaration(kind, file, image) : undefined;
    return own === undefined ? imageDeclarations(kind, file, value, depth + 1) : [own];
  });
}

/** The first line of a version file that is not empty or a comment. */
function versionLine(source: string): string | undefined {
  return source.split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim()).find((l) => l !== "");
}

type Reader = (file: string, source: string) => NodeDeclaration[];

/** `failsafe` keeps every scalar a string: `18.10` must not become the number 18.1. */
const yaml = (read: (file: string, document: unknown) => NodeDeclaration[]): Reader => (file, source) => read(file, parse(source, { schema: "failsafe", merge: true }) as unknown);

const pin = (kind: NodeSourceKind): Reader => (file, source) => {
  const line = versionLine(source);
  return line === undefined ? [] : [declare(kind, file, line)];
};

/** The kind and the reader of each file name searched in the project root and in `docker/`. */
function readerFor(name: string): { kind: NodeSourceKind; read: Reader } | undefined {
  if (name === ".nvmrc" || name === ".node-version") return { kind: name, read: pin(name) };
  if (name === ".tool-versions") {
    return { kind: name, read: (file, source) => source.split(/\r?\n/).flatMap((l) => /^\s*nodejs\s+(\S+)/.exec(l)?.[1] ?? []).map((v) => declare(".tool-versions", file, v)) };
  }
  if (name === "package.json") {
    return {
      kind: "volta",
      read: (file, source) => {
        const volta = record(record(JSON.parse(source) as unknown)["volta"])["node"];
        return typeof volta === "string" ? [declare("volta", file, volta)] : [];
      },
    };
  }
  if (/^(?:(?:Dockerfile|Containerfile)(?:\.(?!dockerignore$)[\w.-]+)?|[\w.-]+\.dockerfile)$/i.test(name)) return { kind: "Dockerfile", read: dockerDeclarations };
  if (/^(?:docker-)?compose(?:\.[\w.-]+)?\.ya?ml$/i.test(name)) return { kind: "compose", read: yaml((file, doc) => imageDeclarations("compose", file, doc)) };
  if (name === ".travis.yml") return { kind: "CI", read: yaml((file, doc) => [...list(record(doc)["node_js"])].map((v) => declare("CI", file, String(v)))) };
  if (name === ".gitlab-ci.yml") return { kind: "CI", read: yaml((file, doc) => imageDeclarations("CI", file, doc)) };
  return undefined;
}

function namesIn(root: string, folder: string): string[] {
  try {
    return readdirSync(join(root, folder)).sort();
  } catch {
    return [];
  }
}

/** The declarations of one file; a link or a file that cannot be read or parsed is one `unknown` declaration. */
function readFile(root: string, file: string, kind: NodeSourceKind, read: Reader): NodeDeclaration[] {
  if (linkRefusal(root, file) !== undefined) return [declare(kind, file, "a symbolic link", "unknown")];
  let source: string;
  try {
    source = stripBom(readFileSync(join(root, file), "utf-8"));
  } catch (error) {
    // A folder with such a name (`docker/`) declares nothing.
    return (error as NodeJS.ErrnoException).code === "EISDIR" ? [] : [declare(kind, file, "an unreadable file", "unknown")];
  }
  try {
    return read(file, source);
  } catch {
    // A broken package.json is reported by its own checks; a broken CI or compose file may declare anything.
    return kind === "volta" ? [] : [declare(kind, file, "a file that cannot be parsed", "unknown")];
  }
}

/**
 * Collects every Node.js version the project's own files declare. Looks at the project root, `docker/`,
 * `.github/workflows/` and `.circleci/`.
 *
 * @param root - The real project folder
 * @returns The declarations, in a stable order
 */
export function readNodeDeclarations(root: string): NodeDeclaration[] {
  const found: NodeDeclaration[] = [];
  const visit = (folder: string, reader: (name: string) => { kind: NodeSourceKind; read: Reader } | undefined): void => {
    for (const name of namesIn(root, folder)) {
      const hit = reader(name);
      if (hit !== undefined) found.push(...readFile(root, folder === "" ? name : `${folder}/${name}`, hit.kind, hit.read));
    }
  };
  visit("", readerFor);
  visit("docker", (name) => (name === "package.json" ? undefined : readerFor(name)));
  visit(".github/workflows", (name) => (/\.ya?ml$/i.test(name) ? { kind: "CI", read: yaml(workflowDeclarations) } : undefined));
  visit(".circleci", (name) => (/^config\.ya?ml$/i.test(name) ? { kind: "CI", read: yaml((file, doc) => imageDeclarations("CI", file, doc)) } : undefined));
  return found;
}
