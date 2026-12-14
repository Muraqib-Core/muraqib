import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isFrameworkEntry, performDeadCodeAudit } from "../../../src/rules/dead-code-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dead-ext-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}
const audit = (files: Record<string, string>): ReturnType<typeof performDeadCodeAudit> => {
  write(files);
  return performDeadCodeAudit(dir);
};

describe("the dead-code rules on .tsx, .jsx, .mts and .cts", () => {
  it.each(["tsx", "jsx", "mts", "cts"])("EMPTY_FUNCTION in .%s", (ext) => {
    expect(audit({ [`src/a.${ext}`]: "export const reset = () => {};\nexport function cleanup() {}\n" }).emptyFunctions.map((e) => e.replace(/^.*\(|\)$/g, "")).sort()).toEqual(["cleanup", "reset"]);
  });

  it.each(["tsx", "jsx", "mts", "cts"])("UNREACHABLE_CODE in .%s", (ext) => {
    expect(audit({ [`src/a.${ext}`]: "export function f() {\n  return 1;\n  log('x');\n}\n" }).unreachableBranches).toEqual([`src/a.${ext}:3`]);
  });

  it.each(["tsx", "jsx", "mts", "cts"])("UNUSED_EXPORT in .%s", (ext) => {
    const result = audit({ [`src/a.${ext}`]: "export function lonely() { return 1; }\n" });
    expect(result.unusedExports).toHaveLength(1);
    expect(result.unusedExports[0]).toContain("lonely");
  });

  it("does not read .js, .mjs and .cjs yet", () => {
    const body = "export const reset = () => {};\nexport function f() {\n  return 1;\n  log('x');\n}\n";
    const result = audit({ "src/a.js": body, "src/a.mjs": body, "src/a.cjs": body });
    expect(result.reports).toEqual([]);
  });
});

describe("UNUSED_EXPORT consumers", () => {
  it.each([
    ["a .tsx file", { "src/Page.tsx": "import { Card } from './Card';\nconsole.log(<Card />);\n" }],
    ["a .jsx file", { "src/Page.jsx": "import { Card } from './Card';\nconsole.log(<Card />);\n" }],
    ["an .mts file", { "src/use.mts": "import { Card } from './Card';\nconsole.log(Card);\n" }],
    ["an .mdx page", { "docs/index.mdx": "import { Card } from '../src/Card';\n\n<Card />\n" }],
    ["an Astro page", { "src/pages-x/index.astro": "---\nimport { Card } from '../Card';\n---\n<Card />\n" }],
    ["a Vue component", { "src/App.vue": "<script setup>\nimport { Card } from './Card';\n</script>\n" }],
    ["a Svelte component", { "src/App.svelte": "<script>\n  import { Card } from './Card';\n</script>\n" }],
  ])("a name used in %s keeps the export alive", (_name, consumer) => {
    expect(audit({ "src/Card.tsx": "export const Card = () => <div />;\n", ...consumer }).unusedExports).toEqual([]);
  });

  it("an export nobody uses is reported", () => {
    expect(audit({ "src/Card.tsx": "export const Card = () => <div />;\n", "src/Other.tsx": "export const Other = () => <p />;\n" }).unusedExports).toHaveLength(2);
  });

  it("an export that a barrel re-exports with `export *` is public, for every extension", () => {
    const result = audit({
      "src/index.ts": "export * from './components';\nexport * from './util';\nexport * from './lib';\n",
      "src/components/index.tsx": "export * from './Card';\n",
      "src/components/Card.tsx": "export const Card = () => <div />;\n",
      "src/util.mts": "export const util = 1;\n",
      "src/lib.jsx": "export const lib = 1;\n",
    });
    expect(result.unusedExports.filter((entry) => /util|lib/.test(entry))).toEqual([]);
  });

  it("a named re-export counts as a use of the name", () => {
    const result = audit({
      "src/Card.tsx": "export const Card = () => <div />;\n",
      "src/components.ts": "export { Card } from './Card';\n",
    });
    expect(result.unusedExports).toEqual([]);
  });

  it("an export written inside a comment or a template literal is not an export", () => {
    const result = audit({
      "src/a.tsx": [
        "/**",
        " * Example:",
        " *   export function documented() {}",
        " */",
        "export const sample = `",
        "export function templated() {}",
        "`;",
        "",
      ].join("\n"),
    });
    expect(result.unusedExports.join(" ")).not.toMatch(/documented|templated/);
    expect(result.unusedExports.join(" ")).toContain("sample");
  });
});

describe("files a framework loads by convention are not reported as unused", () => {
  it.each([
    "app/page.tsx",
    "src/app/layout.tsx",
    "src/app/(shop)/[slug]/page.tsx",
    "src/app/api/og/route.tsx",
    "app/sitemap.ts",
    "pages/index.tsx",
    "src/pages/public/discussions/[id].tsx",
    "pages/api/hello.ts",
    "app/routes/home.tsx",
    "src/routes/index.tsx",
    "middleware.ts",
    "src/middleware.ts",
    "mdx-components.tsx",
    "src/Button.stories.tsx",
  ])("%s", (file) => {
    const result = audit({ [file]: "export const dynamic = 'force-static';\nexport async function generateMetadata() { return {}; }\nexport function loader() { return 1; }\n" });
    expect(result.unusedExports).toEqual([]);
  });

  it("an ordinary component file is still checked", () => {
    expect(audit({ "src/components/Card.tsx": "export const dynamic = 1;\n" }).unusedExports).toHaveLength(1);
  });

  it.each([
    ["app/page.tsx", "app\\page.tsx"],
    ["src/app/api/og/route.tsx", "src\\app\\api\\og\\route.tsx"],
    ["src/pages/public/x.tsx", "C:\\proj\\src\\pages\\public\\x.tsx"],
    ["src/Button.stories.tsx", "src\\Button.stories.tsx"],
    ["src/components/Card.tsx", "src\\components\\Card.tsx"],
    ["src/mdx-components.tsx", "src\\mdx-components.tsx"],
  ])("%s and %s agree", (posix, win) => {
    expect(isFrameworkEntry(win)).toBe(isFrameworkEntry(posix));
  });
});

describe("UNREACHABLE_CODE in React files", () => {
  it("the word return in JSX text, a template literal or a comment is not a jump", () => {
    const source = [
      "export function V() {",
      "  const code = `",
      "return 1;",
      "doSomething();",
      "`;",
      "  /*",
      "  return",
      "  after();",
      "  */",
      "  return (",
      "    <p>",
      "      return to the list",
      "      then go home",
      "    </p>",
      "  );",
      "}",
      "",
    ].join("\n");
    expect(audit({ "src/a.tsx": source }).unreachableBranches).toEqual([]);
  });

  it("a statement after a return is still reported in a component", () => {
    const source = "export function V(): JSX.Element {\n  return <p>x</p>;\n  cleanup();\n}\n";
    expect(audit({ "src/a.tsx": source }).unreachableBranches).toEqual(["src/a.tsx:3"]);
  });
});

describe("EMPTY_FUNCTION in React files", () => {
  it("a default no-op prop, a handler, and a commented body are deliberate", () => {
    const source = [
      "export function Dialog({ onClose = () => {}, onOpen = async () => {} }: Props) {",
      "  const handleClick = () => {};",
      "  const later = () => {",
      "    // wired up by the parent",
      "  };",
      "  return <button onClick={onClose}>{String(onOpen)}{String(handleClick)}{String(later)}</button>;",
      "}",
      "",
    ].join("\n");
    expect(audit({ "src/Dialog.tsx": source }).emptyFunctions).toEqual([]);
  });

  it("a component that is an empty function is reported", () => {
    expect(audit({ "src/a.tsx": "export const Placeholder = () => {};\n" }).emptyFunctions).toHaveLength(1);
  });

  it("an inline handler prop is not a named empty function", () => {
    expect(audit({ "src/a.tsx": "export const A = () => <button onClick={() => {}}>x</button>;\n" }).emptyFunctions).toEqual([]);
  });
});

// A component whose JSX holds an apostrophe, a JSX comment, a lone backtick and a double slash: code after it must still be read as code.
const JSX_BEFORE = [
  "export function Banner({ name }: { name: string }) {",
  "  return (",
  "    <section>",
  "      {/* don't remove */}",
  "      <p>Don't panic, {name}: see http://example.com and press ` to close</p>",
  "      <code>{`hello ${name}`}</code>",
  "    </section>",
  "  );",
  "}",
  "",
].join("\n");

describe("positive cases after real JSX in a .tsx file", () => {
  it("EMPTY_FUNCTION: an empty function declared after a component with JSX text", () => {
    const result = audit({ "src/Banner.tsx": `${JSX_BEFORE}export function cleanup() {}\n` });
    expect(result.emptyFunctions.map((entry) => entry.replace(/^.*\(|\)$/g, ""))).toEqual(["cleanup"]);
  });

  it("UNREACHABLE_CODE: a statement after return in a function that follows JSX text", () => {
    const result = audit({ "src/Banner.tsx": `${JSX_BEFORE}export function stop() {\n  return 1;\n  log('x');\n}\n` });
    expect(result.unreachableBranches).toEqual(["src/Banner.tsx:12"]);
  });

  it("UNREACHABLE_CODE: a statement after return inside a component, after its JSX text", () => {
    const source = ["export function Page() {", "  const view = <p>Don't stop</p>;", "  return view;", "  cleanup();", "}", ""].join("\n");
    expect(audit({ "src/Page.tsx": source }).unreachableBranches).toEqual(["src/Page.tsx:4"]);
  });
});
