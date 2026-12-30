/**
 * Which names a project file exports as an async function, and which imported names of a file are
 * such functions. Resolution is by relative import only (`./x`, `../y/index`, `./x.js` for `x.ts`):
 * names from packages, barrel re-exports (`export { a } from "./b"`) and namespace imports are not followed.
 * Everything is computed lazily and cached, so a file that nobody imports is never analysed.
 */
import path from "node:path";
import { maskLiteralsAndComments } from "./code-mask.js";
import { blankJsxText, mayContainJsx } from "./jsx-text.js";
import { isJavaScriptFamily } from "./module-kind.js";

/** A source file as the file scanner reads it. */
interface IndexedFile {
  relativePath: string;
  content: string;
}

/** What one file exports as async. */
interface AsyncExports {
  named: ReadonlySet<string>;
  defaultAsync: boolean;
}

/** Larger files are not analysed (generated or bundled code); an import from one is not followed. */
const MAX_INDEXED_CHARS = 1_000_000;
const SOURCE_EXTENSIONS: readonly string[] = [".ts", ".tsx", ".mts", ".cts", ".jsx"];
const JS_EXTENSION = /\.(?:[cm]?js|jsx)$/;

const EXPORT_ASYNC_FUNCTION = /\bexport\s+async\s+function\s+([A-Za-z_$][\w$]*)/g;
const EXPORT_ASYNC_CONST = /\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]{1,1000})?=\s*async\b/g;
const EXPORT_DEFAULT_ASYNC = /\bexport\s+default\s+async\s+function\b(?!\s*\*)/;
/** `import clause from "` (the quotes are kept by the masker; the text between them is blanked). */
/** The clause is matched by its grammar, and no `\s*` sits next to another one: both keep the scan linear. */
const IMPORT_FROM = /\bimport\s+(?!\s)(type\s+(?!\s))?((?:[^\s{},*;'"`()=]+\s*,\s*)?(?:\{[^{}'"`;]*\}|\*\s*as\s+[^\s{},*;'"`()=]+)|[^\s{},*;'"`()=]+)\s*\bfrom\s*(["'])/g;

/** The empty set, shared. */
const NONE: ReadonlySet<string> = new Set();

/** Splits `Default, { a, b as c, type d }` into its default name and `[exported, local]` pairs. */
function parseClause(clause: string): { defaultName: string | undefined; named: [string, string][] } {
  const braces = /\{([^}]*)\}/.exec(clause);
  const head = (braces === null ? clause : clause.slice(0, braces.index)).replace(/,\s*$/, "").trim();
  const defaultName = /^[A-Za-z_$][\w$]*$/.test(head) ? head : undefined;
  const named: [string, string][] = [];
  for (const part of (braces?.[1] ?? "").split(",")) {
    const item = part.trim();
    if (item === "" || /^type\s/.test(item)) continue;
    const alias = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(item);
    if (alias?.[1] !== undefined) named.push([alias[1], alias[2] ?? alias[1]]);
  }
  return { defaultName, named };
}

/** A JSX closing or self-closing tag (`</div>`, `<br />`). */
const JSX_TAG = /<\/[A-Za-z][\w.:-]*\s*>|\/>/;

/** Plain `.js`, `.mjs` and `.cjs` files without a JSX tag need no JSX pass (it is a costly scan); every other extension always gets it. */
const hasJsxTag = (file: string, content: string): boolean => !isJavaScriptFamily(file) || JSX_TAG.test(content);

/** Lazy index over the scanned files of one audit run. */
export class AsyncExportIndex {
  private readonly byPath = new Map<string, IndexedFile>();
  private readonly masked = new Map<string, string>();
  private readonly exports = new Map<string, AsyncExports>();

  constructor(files: readonly IndexedFile[]) {
    for (const file of files) this.byPath.set(file.relativePath.replace(/\\/g, "/"), file);
  }

  /** The file's source with strings and comments masked (cached, shared with the caller so it is masked once). */
  maskedSource(relativePath: string): string {
    const key = relativePath.replace(/\\/g, "/");
    let cached = this.masked.get(key);
    if (cached === undefined) {
      const content = this.byPath.get(key)?.content ?? "";
      // JSX text (an apostrophe, `//`, a lone backtick) is not code: blank it so it cannot open a string or comment.
      cached = maskLiteralsAndComments(mayContainJsx(key) && hasJsxTag(key, content) ? blankJsxText(content) : content);
      this.masked.set(key, cached);
    }
    return cached;
  }

  /**
   * Local names in `relativePath` that are bound to an async function exported by another project file.
   *
   * @param relativePath - The importing file, relative to the project root
   * @returns Local names (`import { load as fetchAll }` gives `fetchAll`)
   */
  importedAsyncNames(relativePath: string): ReadonlySet<string> {
    const file = this.byPath.get(relativePath.replace(/\\/g, "/"));
    if (file === undefined) return NONE;
    const masked = this.maskedSource(relativePath);
    if (!masked.includes("import")) return NONE;
    const result = new Set<string>();
    for (const match of masked.matchAll(IMPORT_FROM)) {
      if (match[1] !== undefined || match[2] === undefined || match[3] === undefined) continue;
      const specStart = match.index + match[0].length;
      const specEnd = masked.indexOf(match[3], specStart);
      if (specEnd === -1) continue;
      const specifier = file.content.slice(specStart, specEnd);
      const target = this.resolve(relativePath, specifier);
      if (target === undefined) continue;
      const exported = this.asyncExportsOf(target);
      const clause = parseClause(match[2]);
      if (clause.defaultName !== undefined && exported.defaultAsync) result.add(clause.defaultName);
      for (const [name, local] of clause.named) if (exported.named.has(name)) result.add(local);
    }
    return result;
  }

  private resolve(fromFile: string, specifier: string): string | undefined {
    if (!specifier.startsWith(".")) return undefined;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile.replace(/\\/g, "/")), specifier));
    const stem = base.replace(JS_EXTENSION, "");
    const candidates = [
      ...(JS_EXTENSION.test(base) ? SOURCE_EXTENSIONS.map((ext) => stem + ext) : []),
      base,
      ...SOURCE_EXTENSIONS.map((ext) => base + ext),
      ...SOURCE_EXTENSIONS.map((ext) => `${base}/index${ext}`),
    ];
    return candidates.find((candidate) => this.byPath.has(candidate));
  }

  private asyncExportsOf(relativePath: string): AsyncExports {
    const cached = this.exports.get(relativePath);
    if (cached !== undefined) return cached;
    const file = this.byPath.get(relativePath);
    let result: AsyncExports = { named: NONE, defaultAsync: false };
    if (file !== undefined && file.content.length <= MAX_INDEXED_CHARS) {
      const source = this.maskedSource(relativePath);
      const named = new Set<string>();
      for (const match of source.matchAll(EXPORT_ASYNC_FUNCTION)) if (match[1] !== undefined) named.add(match[1]);
      for (const match of source.matchAll(EXPORT_ASYNC_CONST)) if (match[1] !== undefined) named.add(match[1]);
      result = { named, defaultAsync: EXPORT_DEFAULT_ASYNC.test(source) };
    }
    this.exports.set(relativePath, result);
    return result;
  }
}
