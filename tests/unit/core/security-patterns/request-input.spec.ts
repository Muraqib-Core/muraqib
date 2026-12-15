import { describe, expect, it } from "vitest";
import { createRequestInput } from "../../../../src/core/security-patterns/request-input.js";
import { createSourceView } from "../../../../src/core/security-patterns/source-view.js";

/** Whether the first call argument of `sink(...)` in `content` is request input. */
function derived(content: string, file = "a.ts"): boolean {
  const view = createSourceView(content, file);
  const [span] = view.callArguments(content.lastIndexOf("sink(") + "sink".length) ?? [];
  if (span === undefined) throw new Error("no argument");
  return createRequestInput(view).isRequestDerived(span);
}

describe("createRequestInput", () => {
  it.each([
    "sink(req.body.x);",
    "sink(`a ${req.query.x}`);",
    "sink('a' + request.headers['x']);",
    "sink(ctx.request.body);",
    "sink(c.req.param('id'));",
    "sink(searchParams.get('x'));",
    "const { a } = req.body;\nsink(a);",
    "const { a: b } = req.body;\nsink(b);",
    "const { a = 1 } = req.body;\nsink(a);",
    "const { ...rest } = req.body;\nsink(rest);",
    "const x = req.query.x as string;\nsink(x);",
    "const x: string = req.query.x;\nsink(x);",
    "const a = req.body.a;\nconst b = a + '!';\nsink(b);",
    "const $id = req.params.id;\nsink($id);",
    "const id = formData.get('id');\nsink(id);",
    "list(@Query('term') term: string) {\n  sink(term);\n}",
    "update(@Param('id') readonly id: string, @Body() dto: Dto) {\n  sink(id);\n}",
    "update(@Param('id') id: string, @Body() dto: Dto) {\n  sink(dto.name);\n}",
  ])("%s is request input", (code) => {
    expect(derived(code)).toBe(true);
  });

  it.each([
    "sink('static');",
    "sink(`static ${CONSTANT}`);",
    "sink(value);",
    "sink(Number(req.query.n));",
    "sink(`a ${parseInt(req.query.n, 10)}`);",
    "sink(user.query);",
    "sink({ query: 1 });",
    "const a = 1;\nsink(a);",
    "const other = req.body.x;\nsink(another);",
    "sink('req.body.x');",
    "// sink(req.body.x)\nsink(ok);",
    "list(@Inject('X') dep: Dep, term: string) {\n  sink(dep);\n}",
    "list(@Query('a') a: string, other: string) {\n  sink(other);\n}",
  ])("%s is not request input", (code) => {
    expect(derived(code)).toBe(false);
  });

  it("follows a value assigned on a CRLF file", () => {
    expect(derived("const { a } = req.body;\r\nsink(a);\r\n")).toBe(true);
  });

  it("reads JSX files without being confused by text", () => {
    expect(derived("export const A = () => <p>const {a} = req.body</p>;\nsink(a);", "a.tsx")).toBe(false);
  });
});
