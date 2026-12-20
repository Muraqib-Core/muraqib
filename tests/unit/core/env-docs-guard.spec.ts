import { afterEach, describe, expect, test } from "vitest";
import { collectUsages, EnvDocsGuard, readDocumentedKeys, readNestedExamples } from "../../../src/core/env-docs-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (): string => {
  const root = makeTmpProject();
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

async function detect(root: string): Promise<AuditIssue[]> {
  return (await new EnvDocsGuard(root).execute()).issues;
}

describe("EnvDocsGuard", () => {
  test("missing .env.example gives a single ENV_EXAMPLE_MISSING", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = process.env.A_VAR;\nexport const b = process.env.B_VAR;\n");
    const issues = await detect(root);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("ENV_EXAMPLE_MISSING");
    expect(issues[0]?.message).toContain("A_VAR");
    expect(issues[0]?.message).toContain("B_VAR");
  });

  test("undocumented var reported with file and line", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "DOCUMENTED=1\n");
    writeProjectFile(root, "src/a.ts", "const x = 1;\nexport const a = process.env.DOCUMENTED;\nexport const b = process.env.SECRET_THING;\n");
    const issues = await detect(root);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "ENV_UNDOCUMENTED", module: "env-docs-guard", location: { file: "src/a.ts", line: 3 } });
    expect(issues[0]?.message).toContain("SECRET_THING");
  });

  test("builtin NODE_ENV and CI ignored", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = process.env.NODE_ENV;\nexport const b = process.env.CI;\n");
    expect(await detect(root)).toEqual([]);
  });

  test("documented var (including commented form) not reported", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "# OPTIONAL_ONE=\nexport TWO=x\n");
    writeProjectFile(root, "src/a.ts", 'export const a = process.env.OPTIONAL_ONE;\nexport const b = process.env["TWO"];\n');
    expect(await detect(root)).toEqual([]);
  });

  test("reads names from a one-line destructuring of process.env", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "# nothing\n");
    writeProjectFile(root, "src/a.ts", 'const { PORT, DB_URL: dbUrl, MODE = "dev", NODE_ENV, ...rest } = process.env;\nexport { PORT, dbUrl, MODE, NODE_ENV, rest };\n');
    const names = (await detect(root)).map((issue) => issue.message.split(" ")[0]);
    expect(names).toEqual(["DB_URL", "MODE", "PORT"]);
  });

  test("destructuring of something other than process.env is not an env read", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "# nothing\n");
    writeProjectFile(root, "src/a.ts", "const { A, B } = config;\nexport { A, B };\n");
    expect(await detect(root)).toEqual([]);
  });

  test("process.env.X inside comments and string literals is not a usage, inside ${} it is", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "# nothing\n");
    writeProjectFile(
      root,
      "src/a.ts",
      [
        "// reads process.env.IN_COMMENT",
        'export const sample = "process.env.IN_STRING";',
        "export const url = `http://${process.env.IN_TEMPLATE_EXPRESSION}/x process.env.IN_TEMPLATE_TEXT`;",
        "export const real = process.env.REAL_ONE;",
        "",
      ].join("\n"),
    );
    const names = (await detect(root)).map((issue) => issue.message.split(" ")[0]);
    expect(names).toEqual(["IN_TEMPLATE_EXPRESSION", "REAL_ONE"]);
  });
});

describe("EnvDocsGuard extras", () => {
  test("a clean project is ok, a documented project is ok", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = 1;\n");
    expect((await new EnvDocsGuard(root).execute()).status).toBe("ok");
    writeProjectFile(root, ".env.example", "A_VAR=\n");
    writeProjectFile(root, "src/b.ts", "export const b = process.env.A_VAR;\n");
    expect((await new EnvDocsGuard(root).execute()).status).toBe("ok");
  });

  test("a line with muraqib-ignore-env and files in .muraqibignore are not usages", () => {
    const root = project();
    writeProjectFile(root, ".muraqibignore", "src/skip/\n");
    writeProjectFile(root, "src/skip/a.ts", "export const a = process.env.FROM_IGNORED_FILE;\n");
    writeProjectFile(root, "src/b.ts", "export const b = process.env.MARKED; // muraqib-ignore-env\nexport const c = process.env.KEPT;\n");
    expect([...collectUsages(root).keys()]).toEqual(["KEPT"]);
  });

  test("readDocumentedKeys is undefined without .env.example", () => {
    expect(readDocumentedKeys(project())).toBeUndefined();
  });

  test("a monorepo with an .env.example in each app has no missing root template", async () => {
    const root = project();
    writeProjectFile(root, "apps/web/.env.example", "WEB_URL=\n");
    writeProjectFile(root, "apps/api/.env.example", "API_PORT=\n");
    writeProjectFile(root, "apps/web/src/a.ts", "export const a = process.env.WEB_URL;\n");
    writeProjectFile(root, "apps/api/src/b.ts", "export const b = process.env.API_PORT;\nexport const c = process.env.API_ONLY_IN_CODE;\n");
    const result = await new EnvDocsGuard(root).execute();
    expect(result.issues.map((issue) => `${issue.code}:${issue.message.split(" ")[0]}`)).toEqual(["ENV_UNDOCUMENTED:API_ONLY_IN_CODE"]);
  });

  test("nested templates are searched in app folders only, not in node_modules", async () => {
    const root = project();
    writeProjectFile(root, "node_modules/pkg/.env.example", "A_VAR=\n");
    writeProjectFile(root, "src/a.ts", "export const a = process.env.A_VAR;\n");
    const result = await new EnvDocsGuard(root).execute();
    expect(result.issues[0]).toMatchObject({ code: "ENV_EXAMPLE_MISSING" });
    expect(readNestedExamples(root)).toEqual([]);
  });

  test("an app's template covers only the files under its own folder", async () => {
    const root = project();
    writeProjectFile(root, "examples/demo/.env.example", "DEMO_VAR=\n");
    writeProjectFile(root, "src/a.ts", "export const a = process.env.SRC_VAR;\n");
    writeProjectFile(root, "apps/web/.env.example", "WEB_VAR=\n");
    writeProjectFile(root, "apps/web/src/b.ts", "export const b = process.env.WEB_VAR + process.env.WEB_MISSING;\n");
    const result = await new EnvDocsGuard(root).execute();
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ code: "ENV_EXAMPLE_MISSING" });
    expect(result.issues[0]?.message).toContain("SRC_VAR");
    expect(result.issues[0]?.message).not.toContain("WEB_VAR");
  });

  test("an undocumented variable of an app names that app's template", async () => {
    const root = project();
    writeProjectFile(root, "apps/web/.env.example", "WEB_VAR=\n");
    writeProjectFile(root, "apps/web/src/b.ts", "export const b = process.env.WEB_VAR + process.env.WEB_MISSING;\n");
    const result = await new EnvDocsGuard(root).execute();
    expect(result.issues.map((issue) => issue.message)).toEqual(["WEB_MISSING is read in apps/web/src/b.ts:1 but missing from apps/web/.env.example"]);
  });

  test("a root template and a nested one both document", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "ROOT_VAR=\n");
    writeProjectFile(root, "apps/web/.env.example", "WEB_VAR=\n");
    writeProjectFile(root, "src/a.ts", "export const a = process.env.ROOT_VAR + process.env.WEB_VAR;\n");
    expect((await new EnvDocsGuard(root).execute()).issues).toEqual([]);
  });

  test("INIT_CWD, set by npm for scripts, is not a variable to document", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = process.env.INIT_CWD;\n");
    expect([...collectUsages(root).keys()]).toEqual([]);
  });

  test("missing .env.example is a warning located at the template", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = process.env.A_VAR;\n");
    const result = await new EnvDocsGuard(root).execute();
    expect(result.status).toBe("warning");
    expect(result.issues[0]).toMatchObject({ severity: "warning", location: { file: ".env.example" } });
  });
});

describe("EnvDocsGuard platform variables and non-production paths", () => {
  const reads = (names: readonly string[]): string => names.map((name, index) => `export const v${index} = process.env.${name};\n`).join("");
  const reported = async (root: string): Promise<string[]> => [...collectUsages(root).keys()].sort();

  test.each([
    "GITHUB_ACTIONS", "CIRCLECI", "GITLAB_CI", "TRAVIS", "BUILDKITE", "JENKINS_URL", "TF_BUILD", "TERM", "NO_COLOR", "FORCE_COLOR", "COLORTERM", "HOME", "USER", "SHELL", "TMPDIR", "PATH",
    "CLICOLOR", "CLICOLOR_FORCE", "SystemRoot", "SYSTEMROOT", "comspec", "ComSpec", "windir", "USERPROFILE", "APPDATA", "LANG", "LC_ALL", "PWD",
    "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "npm_config_tag", "npm_package_name", "npm_lifecycle_event", "GITHUB_OUTPUT", "ACTIONS_ID_TOKEN_REQUEST_URL",
  ])("%s is provided by the platform and not reported", async (name) => {
    const root = project();
    writeProjectFile(root, "src/a.ts", reads([name]));
    expect(await reported(root)).toEqual([]);
    expect(await detect(root)).toEqual([]);
  });

  test.each(["PORT", "HOST", "GITHUB_TOKEN", "NPM_ID_TOKEN", "STRIPE_API_KEY", "DATABASE_URL", "npm_custom_thing", "XDGX", "MY_HOME", "MY_SYSTEMROOT", "CLICOLOR_MODE", "TEMP_DIR", "LANGUAGE_API_KEY"])("%s is still reported", async (name) => {
    const root = project();
    writeProjectFile(root, "src/a.ts", reads([name]));
    expect(await reported(root)).toEqual([name]);
    expect((await detect(root)).map((issue) => issue.code)).toEqual(["ENV_EXAMPLE_MISSING"]);
  });

  test("reads in tests, benchmarks, fixtures, examples and docs do not count", async () => {
    const root = project();
    for (const file of ["src/a.test.ts", "test/a.ts", "tests/a.ts", "src/__tests__/a.ts", "bench/a.ts", "packages/bench/a.ts", "fixtures/a.ts", "examples/a.ts", "docs/a.ts"]) {
      writeProjectFile(root, file, reads(["ONLY_IN_NON_PRODUCTION"]));
    }
    expect(await reported(root)).toEqual([]);
  });

  test("the same variable read in production code is reported at the production file", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "OTHER=1\n");
    writeProjectFile(root, "test/a.ts", reads(["SHARED_VAR"]));
    writeProjectFile(root, "src/b.ts", reads(["SHARED_VAR"]));
    expect((await detect(root)).map((issue) => issue.location?.file)).toEqual(["src/b.ts"]);
  });

  test("Vite built-ins on import.meta.env are not variables to document, a real VITE_ variable is", () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = import.meta.env.PROD;\nexport const b = import.meta.env.DEV ? 1 : 2;\nexport const c = import.meta.env.MODE + import.meta.env.BASE_URL + import.meta.env.SSR;\nconst { PROD, DEV } = import.meta.env;\nexport const d = import.meta.env.VITE_API_URL;\nexport const e = import.meta.env['MODE'];\n");
    expect([...collectUsages(root).keys()]).toEqual(["VITE_API_URL"]);
  });

  test("the same names read from process.env are the project's own variables", () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = process.env.MODE;\nconst { PROD } = process.env;\n");
    expect([...collectUsages(root).keys()].sort()).toEqual(["MODE", "PROD"]);
  });

  test("variables set by Next.js, Vercel and test runners are not reported, NEXT_PUBLIC_ ones the project defines are", async () => {
    const root = project();
    writeProjectFile(root, ".env.example", "OTHER=1\n");
    writeProjectFile(root, "src/a.ts", reads(["NEXT_RUNTIME", "VERCEL_ENV", "VERCEL_URL", "VITEST", "JEST_WORKER_ID", "NEXT_PUBLIC_API_URL", "VERCEL_TOKEN"]));
    const names = (await detect(root)).map((issue) => issue.message);
    expect(names).toHaveLength(2);
    expect(names.some((message) => message.includes("NEXT_PUBLIC_API_URL"))).toBe(true);
    expect(names.some((message) => message.includes("VERCEL_TOKEN"))).toBe(true);
  });
});
