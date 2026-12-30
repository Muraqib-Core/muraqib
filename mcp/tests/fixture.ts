import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** A fake token assembled at run time, so no scanner sees one in this repository. */
export const FAKE_TOKEN = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
export const LEAK = `export const token = "${FAKE_TOKEN}";\n`;

/** The fields of the audit and verify results that the tests read. */
export interface Output {
  verdict: string;
  total: number;
  has_more: boolean;
  next_offset?: number;
  issues: Array<{ file: string }>;
  clean_fix: boolean;
  counts: Record<string, number>;
  ignoreFileChanged: boolean;
  newIgnoreComments: Array<{ file: string; line: number; marker: string }>;
}

/** A small project in a temporary folder. */
export function project(files: Record<string, string> = {}): { root: string; write: (name: string, text: string) => void } {
  const root = mkdtempSync(join(tmpdir(), "mcp-project-"));
  const write = (name: string, text: string): void => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  write("package.json", JSON.stringify({ name: "fixture", version: "1.0.0", engines: { node: ">=20" } }));
  for (const [name, text] of Object.entries(files)) write(name, text);
  return { root, write };
}
