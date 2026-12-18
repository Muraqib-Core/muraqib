import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { put, tmp } from "../fix/helpers.js";

/** Source with two implicit-any parameters on one line: the flag `noImplicitAny` adds two errors there (one place to type). */
export const MATH_SRC = "export function add(a, b) {\n  return a + b;\n}\n";

/** The annotated line a model should return for {@link MATH_SRC}. */
export const MATH_FIXED_LINE = "export function add(a: number, b: number): number {";

/** A small project with noImplicitAny off, real compiler linked and a test that reads the source. */
export function aiProject(options: { crlf?: boolean; test?: string; strictOnly?: boolean } = {}): string {
  const root = tmp("agent-v2-ai-");
  const eol = options.crlf === true ? "\r\n" : "\n";
  put(root, "package.json", `{${eol}  "name": "ai-demo",${eol}  "version": "1.0.0",${eol}  "scripts": {${eol}    "test": "node check.js"${eol}  }${eol}}${eol}`);
  put(root, "tsconfig.json", `{${eol}  "compilerOptions": {${eol}    "target": "ES2020",${eol}    "module": "commonjs",${eol}    "noEmit": true,${eol}    "${options.strictOnly === true ? "strict" : "noImplicitAny"}": false${eol}  },${eol}  "include": ["src"]${eol}}${eol}`);
  put(root, "src/math.ts", options.crlf === true ? MATH_SRC.replace(/\n/g, "\r\n") : MATH_SRC);
  put(root, "check.js", options.test ?? "require('fs').readFileSync('src/math.ts','utf8');\n");
  const compiler = dirname(createRequire(import.meta.url).resolve("typescript/package.json"));
  mkdirSync(join(root, "node_modules"), { recursive: true });
  symlinkSync(compiler, join(root, "node_modules", "typescript"), process.platform === "win32" ? "junction" : "dir");
  return root;
}
