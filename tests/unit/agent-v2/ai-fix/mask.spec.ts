import { rmSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { parseEdits } from "../../../../src/agent-v2/ai-fix/edits.js";
import { maskMessage } from "../../../../src/agent-v2/ai-fix/mask.js";
import { buildPayload } from "../../../../src/agent-v2/ai-fix/payload.js";
import { parseTscErrors } from "../../../../src/agent-v2/ai-fix/tsc-errors.js";
import { put, tmp } from "../fix/helpers.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

/** Built by concatenation: no credential-shaped literal is committed. */
const PASSWORD = ["Xk9!mQ2", "#vL7pR4wT"].join("");
const PLAIN = ["correct", " horse ", "battery"].join("");

function build(source: string, line: number, message = "Parameter 'a' implicitly has an 'any' type.", file = "src/a.ts"): { root: string; built: ReturnType<typeof buildPayload> } {
  const root = tmp("agent-v2-mask-");
  roots.push(root);
  put(root, file, source);
  return { root, built: buildPayload(root, parseTscErrors([`${file}(${line},1): error TS7006: ${message}`])) };
}

describe("--ai-fix sends no literal or comment content", () => {
  test.each([
    ["typed constant", `const dbPassword: string = "${PASSWORD}";`],
    ["JSON-style property", `const c = {"password": "${PLAIN}"};`],
    ["positional argument", `connect("db", "${PLAIN}");`],
    ["template literal", `const t = \`${PLAIN} \${host} ${PASSWORD}\`;`],
    ["multi-line template", `const t = \`\n${PLAIN}\n${PASSWORD}\`;`],
    ["line comment", `// the password is ${PLAIN}`],
    ["block comment", `/**\n * ${PLAIN}\n * ${PASSWORD}\n */`],
    ["regex", `const r = /${PLAIN}/i;`],
    ["long number", "const pin = 90817263;"],
  ])("%s in the context lines", (_name, context) => {
    const { built } = build(`${context}\nexport function f(a) {}\n`, context.split("\n").length + 1);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const sent = `${built.system}\n${built.prompt}`;
    for (const value of [PASSWORD, PLAIN, "90817263"]) expect(sent).not.toContain(value);
    expect(sent).toContain("export function f(a) {}");
  });

  test("JSX text and attributes are hidden", () => {
    const { built } = build(`const v = <p title="${PLAIN}">${PLAIN}</p>;\nexport function f(a) {}\n`, 2, undefined, "src/a.tsx");
    expect(built.ok && built.prompt.includes(PLAIN)).toBe(false);
    expect(built.ok).toBe(true);
  });

  test("string literal types and quoted values are removed from compiler messages", () => {
    const message = `Argument of type '"${PASSWORD}"' is not assignable to parameter of type '${PLAIN}'.`;
    const { built } = build(`const k = "${PLAIN}";\nexport function f(a) {}\n`, 2, message);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.prompt).not.toContain(PASSWORD);
    expect(built.prompt).not.toContain(PLAIN);
    expect(maskMessage(`type '"${PASSWORD}...`, [])).not.toContain(PASSWORD);
  });

  test("a file that does not parse is not sent", () => {
    expect(build(`const k = "${PLAIN};\nexport function f(a) {\n`, 2).built).toMatchObject({ ok: false });
  });
});

describe("tokens are put back locally", () => {
  const LINE = `export function f(a, b = "${PLAIN}") {} // ${PLAIN}`;

  function setup(): { root: string; spots: Extract<ReturnType<typeof buildPayload>, { ok: true }>["spots"]; masked: string } {
    const { root, built } = build(`${LINE}\r\n`, 1);
    if (!built.ok) throw new Error(built.reason);
    return { root, spots: built.spots, masked: built.spots[0]?.masked ?? "" };
  }
  const reply = (replacement: string): string => JSON.stringify({ edits: [{ file: "src/a.ts", line: 1, replacement }] });

  test("the annotated line gets its original literals and comment back", () => {
    const { root, spots, masked } = setup();
    expect(masked).not.toContain(PLAIN);
    const parsed = parseEdits(reply(masked.replace("(a,", "(a: number,")), spots, root);
    expect(parsed.edits).toEqual([{ file: "src/a.ts", content: `${LINE.replace("(a,", "(a: number,")}\r\n` }]);
  });

  test.each([
    ["a dropped token", (m: string) => m.replace("(a,", "(a: number,").replace(/__MQ1__/, "")],
    ["a changed token", (m: string) => m.replace("__MQ1__", "__MQ9__")],
    ["text added inside a literal", (m: string) => m.replace('__MQ1__"', '__MQ1__x"')],
    ["a repeated token", (m: string) => `${m} __MQ1__`],
  ])("refuses %s", (_name, change) => {
    const { root, spots, masked } = setup();
    const parsed = parseEdits(reply(change(masked)), spots, root);
    expect(parsed.accepted).toBe(0);
    expect(parsed.discarded).toHaveLength(1);
  });
});
