/**
 * Synthetic projects with KNOWN planted problems, used to measure the agent-v2 fixers honestly.
 *
 * Every project is an in-memory file map written to a temp folder at run time. Fake secrets are
 * assembled from string parts when {@link buildEvalProjects} runs, so no secret-like literal is
 * ever committed. Each planted problem carries its expected outcome and a ground-truth check that
 * runs on the FINAL working tree (the expectation is written down before the fixers run and is
 * never adjusted to match what they do).
 */

export type ProblemKind = "floating-promise" | "deprecated-buffer" | "hardcoded-secret" | "env-documentation" | "react-async-effect" | "public-env-secret" | "security-pattern" | "env-gitignore" | "config-engines" | "tsconfig-flag";

/** `fix`: the file must end up repaired. `decision`: the fixer must ask. `skip`: the fixer must leave it alone. */
export type ExpectedOutcome = "fix" | "decision" | "skip";

/** Project-relative path (with `/`) to file content. */
export type FileTree = ReadonlyMap<string, string>;

/** One planted problem and how to verify the outcome. */
export interface PlantedProblem {
  id: string;
  kind: ProblemKind;
  expected: ExpectedOutcome;
  /** File whose content the fixer must change (or must NOT change for decision/skip). */
  file: string;
  description: string;
  /** Ground truth on the final tree. `original` is the tree as planted. Must be false before any fix for `fix` problems. */
  check(finalTree: FileTree, original: FileTree): boolean;
}

export interface EvalProject {
  id: string;
  description: string;
  files: FileTree;
  problems: PlantedProblem[];
  /** Every fake secret value planted in the project (used to prove none leaks into output). */
  secrets: string[];
  /**
   * When present the project is a git repository: these files are committed, every other file stays untracked.
   * Without it the folder is not a repository.
   */
  git?: { tracked: readonly string[] };
  /**
   * The project's compiler is needed to judge a tsconfig flag. When true the harness links this package's own
   * `typescript` into the project's `node_modules`, like `npm install` would. Without a TypeScript to link the
   * flag stays manual, which is the same "left alone" outcome (for another reason).
   */
  linkTypeScript?: boolean;
}

const ENV_EXAMPLE = ".env.example";

/** Lines of `text` as a set-like lookup: true when `snippet` appears as whole, contiguous line(s). */
function hasLines(text: string | undefined, snippet: string): boolean {
  // Regex /\r\n/g: accepts a Windows line break "a\r\nb" (becomes "a\nb"); rejects a lone "\n" (left as is).
  return text !== undefined && `\n${text.replace(/\r\n/g, "\n")}\n`.includes(`\n${snippet}\n`);
}

/** True when the file ends up with the statement given an `await` and the bare statement is gone. */
function awaited(finalTree: FileTree, file: string, statement: string): boolean {
  const text = finalTree.get(file);
  // Regex /^\s*/: accepts the leading blanks of "  fetch(x);" (two spaces); it also matches "" for "fetch(x);".
  const indent = /^\s*/.exec(statement)?.[0] ?? "";
  return hasLines(text, `${indent}await ${statement.trimStart()}`) && !hasLines(text, statement);
}

/** True when no file in the tree contains `value`. */
function absentEverywhere(finalTree: FileTree, value: string): boolean {
  return [...finalTree.values()].every((text) => !text.includes(value));
}

/** `NAME=` with an empty value is documented in `.env.example`. */
function documentsEmpty(finalTree: FileTree, name: string): boolean {
  return hasLines(finalTree.get(ENV_EXAMPLE), `${name}=`);
}

function problem(p: PlantedProblem): PlantedProblem {
  return p;
}

function floatingFix(id: string, file: string, statement: string, description: string): PlantedProblem {
  return problem({ id, kind: "floating-promise", expected: "fix", file, description, check: (final) => awaited(final, file, statement) });
}

/** The suffix the fixer appends to a chain written in TypeScript. */
const TS_CATCH = ".catch((error: unknown) => { console.error(error); })";

/** True when the file ends up with `after` (the chain with its logging `.catch()`) as whole lines and `before` is gone. */
function caught(finalTree: FileTree, file: string, before: string, after: string): boolean {
  return hasLines(finalTree.get(file), after) && !hasLines(finalTree.get(file), before);
}

function chainFix(id: string, file: string, before: string, after: string, description: string): PlantedProblem {
  return problem({ id, kind: "floating-promise", expected: "fix", file, description, check: (final) => caught(final, file, before, after) });
}

function unchanged(id: string, kind: ProblemKind, expected: "decision" | "skip", file: string, snippet: string, description: string): PlantedProblem {
  return problem({ id, kind, expected, file, description, check: (final) => hasLines(final.get(file), snippet) });
}

function secretFix(id: string, file: string, value: string, envName: string, description: string, extra?: (final: FileTree) => boolean): PlantedProblem {
  return problem({
    id,
    kind: "hardcoded-secret",
    expected: "fix",
    file,
    description,
    check: (final) =>
      absentEverywhere(final, value) &&
      (final.get(file) ?? "").includes(`process.env.${envName}`) &&
      documentsEmpty(final, envName) &&
      (extra?.(final) ?? true),
  });
}

/** A Bearer literal that must become `` `Bearer ${process.env.NAME}` ``: the prefix stays, the token goes. */
function bearerFix(id: string, file: string, value: string, envName: string, description: string): PlantedProblem {
  const template = `\`Bearer \${process.env.${envName}}\``;
  return secretFix(id, file, value, envName, description, (final) => (final.get(file) ?? "").includes(template));
}

function envFix(id: string, name: string, description: string): PlantedProblem {
  return problem({ id, kind: "env-documentation", expected: "fix", file: ENV_EXAMPLE, description, check: (final) => documentsEmpty(final, name) });
}

function tree(entries: Record<string, string>): FileTree {
  return new Map(Object.entries(entries));
}

const PACKAGE_JSON = `${JSON.stringify({ name: "eval-project", version: "1.0.0" })}\n`;

/** Fake Stripe-style live key, assembled at run time. `tag` makes each one distinct. */
function fakeStripeKey(tag: string): string {
  return ["sk", "live", `${tag}A1b2C3d4E5f6G7h8I9j0`].join("_");
}

/** Fake password value, assembled at run time. */
function fakePassword(): string {
  return ["Zq7", "Lm2", "Xv9", "Rk4", "Wt8"].join("-");
}

/** Fake random-looking key value (32+ characters, digits, no sample words), assembled at run time. */
function fakeApiKeyValue(): string {
  return ["Zk3nQ8vT1xLp", "R7bW5mYc2HdE", "9sUaJf4GoN6iVt0q"].join("");
}

/** Fake Bearer token (24 characters), assembled at run time. */
function fakeBearerToken(): string {
  return ["abcDEF123456", "ghiJKL789012"].join("");
}

/** Fake JWT-shaped token (three base64url parts), assembled at run time. `tag` makes each one distinct. */
function fakeJwt(tag: string): string {
  return ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", `${tag}dBjftJeZ4CVPmB92K27uhbUJU1p1r`].join(".");
}

/** Fake GitHub personal access token, assembled at run time. */
function fakeGithubToken(tag: string): string {
  return ["ghp", `${tag}abcdefghijklmnopqrstuvwxyz0123456789`].join("_");
}

/** Fake PEM-like private key (header, body, footer) assembled at run time. */
function fakePem(): { header: string; body: string; footer: string } {
  return {
    header: ["-----BEGIN", "PRIVATE", "KEY-----"].join(" "),
    body: ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "BKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj"].join(""),
    footer: ["-----END", "PRIVATE", "KEY-----"].join(" "),
  };
}

function projectA(): EvalProject {
  const stripe = fakeStripeKey("a");
  const password = fakePassword();
  const apiKey = fakeApiKeyValue();
  const ghToken = fakeGithubToken("a");
  const partnerJwt = fakeJwt("p");
  const genericJwt = fakeJwt("g");
  const orders = [
    "export async function syncOrders(base: string): Promise<void> {",
    "  fetch(`${base}/orders`);",
    "  fetch(`${base}/orders/refresh`, {",
    '    method: "POST",',
    '    headers: { "content-type": "application/json" },',
    "  });",
    "  console.log(\"synced\");",
    "}",
    "",
    "export const notifyAll = async (urls: string[]): Promise<void> => {",
    '  fetch(urls[0] ?? "/ping");',
    "};",
    "",
  ].join("\n");
  const files = tree({
    "package.json": PACKAGE_JSON,
    "src/orders.ts": orders,
    "src/payments.ts": `export const stripeKey = "${stripe}";\n`,
    "src/admin.ts": `export const adminPassword = "${password}";\n`,
    "src/mailer.ts": `export const mailer = { host: "smtp.example.test", apiKey: "${apiKey}" };\n`,
    "src/jobs.ts": [
      "async function notify(orderId: number, status: string): Promise<void> {",
      "  await fetch(`/notify/${orderId}/${status}`);",
      "}",
      "",
      "export async function finish(orderId: number): Promise<void> {",
      '  notify(orderId, "done");',
      "}",
      "",
    ].join("\n"),
    "src/charge.ts": "export async function charge(orderId: number): Promise<void> {\n  await fetch(`/charge/${orderId}`);\n}\n",
    "src/billing-job.ts": ['import { charge } from "./charge";', "", "export async function bill(orderId: number): Promise<void> {", "  charge(orderId);", "}", ""].join("\n"),
    "src/store.ts": [
      "export class Store {",
      "  async flush(id: number): Promise<void> {",
      "    await fetch(`/flush/${id}`);",
      "  }",
      "",
      "  async close(id: number): Promise<void> {",
      "    this.flush(id);",
      "  }",
      "}",
      "",
    ].join("\n"),
    "src/github.ts": `export const github = { Authorization: "Bearer ${ghToken}" };\n`,
    "src/partner.ts": `export const partnerAuth = "Bearer ${partnerJwt}";\n`,
    "src/gateway.ts": `export const gateway = { Authorization: "Bearer ${genericJwt}" };\n`,
    "src/config.ts": [
      "export const port = Number(process.env.PORT ?? \"3000\");",
      "export const dbHost = process.env.DATABASE_HOST ?? \"localhost\";",
      "export const issuer = process.env.JWT_ISSUER ?? \"api\";",
      "export const logLevel = process.env.LOG_LEVEL ?? \"info\";",
      "",
    ].join("\n"),
  });
  return {
    id: "api-basic",
    description: "Clear cases: floating promises in async code (bare fetch, calls with arguments, imported and this. calls), hardcoded secrets (three plain, three Bearer headers whose prefix must survive), undocumented env vars and no .env.example",
    files,
    secrets: [stripe, password, apiKey, ghToken, partnerJwt, genericJwt],
    problems: [
      floatingFix("a-fp-simple", "src/orders.ts", "  fetch(`${base}/orders`);", "single-line floating fetch in an async function"),
      floatingFix("a-fp-multiline", "src/orders.ts", "  fetch(`${base}/orders/refresh`, {", "multi-line floating fetch statement in an async function"),
      floatingFix("a-fp-arrow", "src/orders.ts", '  fetch(urls[0] ?? "/ping");', "floating fetch inside an async arrow function"),
      floatingFix("a-fp-args", "src/jobs.ts", '  notify(orderId, "done");', "call with arguments to an async function of the same file, inside an async function"),
      floatingFix("a-fp-imported", "src/billing-job.ts", "  charge(orderId);", "call to an async function imported with a relative import, inside an async function"),
      floatingFix("a-fp-this-method", "src/store.ts", "    this.flush(id);", "this.method(args) for an async method of the same file, inside an async method"),
      secretFix("a-secret-stripe", "src/payments.ts", stripe, "STRIPE_KEY", "Stripe-style key in a const, expected process.env.STRIPE_KEY"),
      secretFix("a-secret-password", "src/admin.ts", password, "ADMIN_PASSWORD", "password assignment, expected process.env.ADMIN_PASSWORD"),
      secretFix("a-secret-api-key", "src/mailer.ts", apiKey, "API_KEY", "secret-named object property (apiKey) with a random-looking literal, expected process.env.API_KEY"),
      bearerFix("a-secret-bearer-github", "src/github.ts", ghToken, "GITHUB_TOKEN", "Bearer header with a GitHub token: the variable is named after the token format and the Bearer prefix stays"),
      bearerFix("a-secret-bearer-key", "src/partner.ts", partnerJwt, "PARTNER_AUTH", "Bearer literal with a JWT assigned to partnerAuth: the variable is named after the enclosing key"),
      bearerFix("a-secret-bearer-generic", "src/gateway.ts", genericJwt, "AUTHORIZATION_TOKEN", "Bearer JWT under the generic Authorization key: no specific name is known, so AUTHORIZATION_TOKEN"),
      envFix("a-env-port", "PORT", "PORT is read but there is no .env.example"),
      envFix("a-env-db-host", "DATABASE_HOST", "DATABASE_HOST is read but undocumented"),
      envFix("a-env-jwt", "JWT_ISSUER", "JWT_ISSUER is read but undocumented"),
      envFix("a-env-log", "LOG_LEVEL", "LOG_LEVEL is read but undocumented"),
    ],
  };
}

function projectB(): EvalProject {
  const stripe = fakeStripeKey("b");
  const envExample = "# Worker settings - edit me\nQUEUE_URL=redis://localhost:6379\n\nSTRIPE_KEY=\n";
  const billingLine = "export const stripeSecret = process.env.STRIPE_KEY;";
  const files = tree({
    "package.json": PACKAGE_JSON,
    [ENV_EXAMPLE]: envExample,
    "src/worker.ts": [
      "export class Worker {",
      "  private readonly queue = process.env.QUEUE_URL ?? \"\";",
      "  private readonly timeout = Number(process.env.WORKER_TIMEOUT_MS ?? \"5000\");",
      "",
      "  async run(): Promise<number> {",
      "    fetch(`${this.queue}/next`);",
      "    return this.timeout;",
      "  }",
      "}",
      "",
    ].join("\n"),
    "src/metrics.ts": 'export const metricsPort = Number(process.env.METRICS_PORT ?? "9100");\n',
    "src/billing.ts": `${billingLine}\n`,
    "src/clients.ts": ["export const clients = {", '  region: "eu-west-1",', `  stripeKey: "${stripe}",`, "};", ""].join("\n"),
  });
  return {
    id: "worker-partial",
    description: "Partial .env.example to preserve, a floating promise in an async method, a secret in an object property whose natural name is already taken",
    files,
    secrets: [stripe],
    problems: [
      problem({
        id: "b-env-preserved",
        kind: "env-documentation",
        expected: "fix",
        file: ENV_EXAMPLE,
        description: "the existing .env.example must be kept byte for byte, with only missing names appended",
        check: (final) => (final.get(ENV_EXAMPLE) ?? "").startsWith(envExample) && documentsEmpty(final, "WORKER_TIMEOUT_MS"),
      }),
      envFix("b-env-metrics", "METRICS_PORT", "METRICS_PORT is read but missing from the partial .env.example"),
      floatingFix("b-fp-method", "src/worker.ts", "    fetch(`${this.queue}/next`);", "floating fetch in an async class method"),
      secretFix("b-secret-collision", "src/clients.ts", stripe, "STRIPE_KEY_2", "secret in an object property; STRIPE_KEY is already used and documented, so the new name must be STRIPE_KEY_2", (final) =>
        hasLines(final.get("src/billing.ts"), billingLine) && hasLines(final.get(ENV_EXAMPLE), "STRIPE_KEY=")
      ),
    ],
  };
}

function projectC(): EvalProject {
  const first = fakeStripeKey("c1");
  const second = fakeStripeKey("c2");
  const templated = fakeStripeKey("c3");
  const inTest = fakeStripeKey("c4");
  const bearer = fakeBearerToken();
  const schemeToken = fakeGithubToken("c");
  const basicPassword = ["Zq8vK2", "mNx9Rt"].join("");
  const basic = Buffer.from(`svc:${basicPassword}`).toString("base64");
  const pem = fakePem();
  const pemLines = [`export const pem = \`${pem.header}`, pem.body, `${pem.footer}\`;`];
  const files = tree({
    "package.json": PACKAGE_JSON,
    "src/plain.ts": ["export function warm(): void {", '  fetch("/warm");', "}", ""].join("\n"),
    "src/callback.ts": [
      "export async function load(done: Promise<void>): Promise<void> {",
      "  await done;",
      "  done.then(() => {",
      '    fetch("/after");',
      "  });",
      "}",
      "",
    ].join("\n"),
    "src/boot.ts": 'fetch("/boot");\n',
    "src/easy.ts": ["export async function ping(): Promise<void> {", '  fetch("/ping");', "}", ""].join("\n"),
    "src/pair.ts": `export const keys = ["${first}", "${second}"];\n`,
    "src/template.ts": `export const auth = \`\${prefix}${templated}\`;\n`,
    "src/pem.ts": `${pemLines.join("\n")}\n`,
    "src/batch.ts": [
      "export async function warmAll(): Promise<void> {",
      "  Promise.all([",
      '    fetch("/a"),',
      '    fetch("/b"),',
      "  ]);",
      "}",
      "",
    ].join("\n"),
    "src/each.ts": [
      "async function store(id: number): Promise<void> {",
      "  await fetch(`/store/${id}`);",
      "}",
      "",
      "export function storeAll(ids: number[]): void {",
      "  ids.forEach((id) => {",
      "    store(id);",
      "  });",
      "}",
      "",
    ].join("\n"),
    "src/headers.ts": `export const headers = { Authorization: "Bearer ${bearer}" };\n`,
    "src/token-scheme.ts": `export const headers = { Authorization: "Token ${schemeToken}" };\n`,
    "src/basic-header.ts": `export const headers = { Authorization: "Basic ${basic}" };\n`,
    "src/encode.ts": `export const token = Buffer.from("svc:${basicPassword}").toString("base64");\n`,
    "src/remote.ts": `export const endpoint = "https://svc:${basicPassword}@api.corp.net/v1";\n`,
    "tests/payment.spec.ts": `export const key = "${inTest}";\n`,
  });
  return {
    id: "tricky",
    description: "Cases where the right behaviour is to ask or to leave the code alone, plus one easy await",
    files,
    secrets: [first, second, templated, inTest, bearer, schemeToken, basic, basicPassword, pem.body],
    problems: [
      unchanged("c-fp-plain", "floating-promise", "decision", "src/plain.ts", '  fetch("/warm");', "floating promise in a plain (non-async) function: must ask"),
      unchanged("c-fp-then-callback", "floating-promise", "decision", "src/callback.ts", '    fetch("/after");', "floating promise inside a .then callback: must ask, not edit"),
      unchanged("c-fp-top-level", "floating-promise", "decision", "src/boot.ts", 'fetch("/boot");', "floating promise at module top level: must ask"),
      floatingFix("c-fp-easy", "src/easy.ts", '  fetch("/ping");', "the one easy await in an async function"),
      unchanged("c-fp-promise-all", "floating-promise", "skip", "src/batch.ts", ["  Promise.all([", '    fetch("/a"),', '    fetch("/b"),', "  ]);"].join("\n"), "dropped Promise.all inside an async function: awaiting a combined promise is a design decision, must stay manual"),
      unchanged("c-fp-args-in-callback", "floating-promise", "decision", "src/each.ts", "    store(id);", "call with arguments inside a non-async forEach callback: must ask, not edit"),
      unchanged("c-secret-two-on-line", "hardcoded-secret", "skip", "src/pair.ts", `export const keys = ["${first}", "${second}"];`, "two secret literals on one line: ambiguous, must skip"),
      unchanged("c-secret-template", "hardcoded-secret", "skip", "src/template.ts", `export const auth = \`\${prefix}${templated}\`;`, "secret inside a template literal with interpolation: must skip"),
      unchanged("c-secret-pem", "hardcoded-secret", "skip", "src/pem.ts", pemLines.join("\n"), "multi-line PEM-like secret: must skip"),
      unchanged("c-secret-bearer", "hardcoded-secret", "skip", "src/headers.ts", `export const headers = { Authorization: "Bearer ${bearer}" };`, "Bearer token in a header value: replacing the literal would drop the Bearer prefix, must stay manual"),
      unchanged("c-secret-token-scheme", "hardcoded-secret", "skip", "src/token-scheme.ts", `export const headers = { Authorization: "Token ${schemeToken}" };`, "a Token-scheme header with a GitHub token: only Bearer is rebuilt as a template, any other prefix must not be dropped, must stay manual"),
      unchanged("c-secret-basic-header", "hardcoded-secret", "skip", "src/basic-header.ts", `export const headers = { Authorization: "Basic ${basic}" };`, "Basic credential in a header value: replacing the literal would drop the Basic prefix, must stay manual"),
      unchanged("c-secret-basic-encode", "hardcoded-secret", "skip", "src/encode.ts", `export const token = Buffer.from("svc:${basicPassword}").toString("base64");`, "user:password given to Buffer.from: the header is built by hand, must stay manual"),
      unchanged("c-secret-url-credential", "hardcoded-secret", "skip", "src/remote.ts", `export const endpoint = "https://svc:${basicPassword}@api.corp.net/v1";`, "URL with credentials: a person may split the URL, must stay manual"),
      unchanged("c-secret-in-test", "hardcoded-secret", "skip", "tests/payment.spec.ts", `export const key = "${inTest}";`, "live-looking key in a spec file: sample data, must stay untouched"),
    ],
  };
}

/**
 * A React project (`.tsx` and `.jsx`): a floating fetch in an async helper is fixable, the same call inside a
 * hook callback or a JSX prop handler must stay manual, and the `.jsx` file must never receive TypeScript syntax.
 * An async `useEffect` callback and a secret-named `NEXT_PUBLIC_` variable are reported by the audit but have no fixer: both must stay untouched.
 */
function projectD(): EvalProject {
  const publicSecret = fakeStripeKey("d1");
  const files = tree({
    "package.json": PACKAGE_JSON,
    "src/Feed.tsx": [
      'import { useEffect, useState } from "react";',
      "",
      "export function Feed({ id }: { id: string }): JSX.Element {",
      "  const [items, setItems] = useState<string[]>([]);",
      "  useEffect(async () => {",
      "    const res = await fetch(`/api/feed/${id}`);",
      "    setItems(await res.json());",
      "  }, [id]);",
      "  return <ul>{items.map((item) => <li key={item}>Here's {item}</li>)}</ul>;",
      "}",
      "",
    ].join("\n"),
    ".env.local": `NEXT_PUBLIC_STRIPE_SECRET_KEY=${publicSecret}\n`,
    "src/Profile.tsx": [
      "export async function refreshProfile(id: string): Promise<void> {",
      "  fetch(`/api/profile/${id}`);",
      "}",
      "",
      "export function ProfileButton({ id }: { id: string }): JSX.Element {",
      "  return <button onClick={async () => { await refreshProfile(id); }}>Don't wait</button>;",
      "}",
      "",
    ].join("\n"),
    "src/Tracker.tsx": [
      'import { useEffect } from "react";',
      "",
      "export function Tracker({ page }: { page: string }): JSX.Element {",
      "  useEffect(() => {",
      "    fetch(`/api/track/${page}`);",
      "  }, [page]);",
      "  return <p>{page}</p>;",
      "}",
      "",
    ].join("\n"),
    "src/LikeButton.tsx": [
      "export function LikeButton({ id }: { id: string }): JSX.Element {",
      "  return (",
      "    <button",
      "      onClick={() => {",
      "        fetch(`/api/like/${id}`);",
      "      }}",
      "    >",
      "      Like",
      "    </button>",
      "  );",
      "}",
      "",
    ].join("\n"),
    "src/server.js": [
      'const https = require("https");',
      'const { exec } = require("child_process");',
      "",
      'const jwtSecret = process.env.JWT_SECRET || "dev-secret";',
      "const agent = new https.Agent({ rejectUnauthorized: false });",
      "",
      "function ping(req, res) {",
      "  exec(`ping -c 1 ${req.query.host}`, () => res.end());",
      "}",
      "",
      "module.exports = { jwtSecret, agent, ping };",
      "",
    ].join("\n"),
    "src/sync.jsx": [
      "export async function syncAll(url) {",
      "  fetch(url);",
      "}",
      "",
      "export function warm(url) {",
      "  fetch(`${url}/warm`);",
      "}",
      "",
    ].join("\n"),
  });
  return {
    id: "react-app",
    description: "A React app: an await in an async helper, hook and handler callbacks left manual, an async effect that is rewritten, a public secret variable and insecure server patterns left manual, and a .jsx file that must stay plain JavaScript",
    files,
    secrets: [publicSecret],
    problems: [
      floatingFix("d-fp-tsx-async-helper", "src/Profile.tsx", "  fetch(`/api/profile/${id}`);", "floating fetch in an async helper of a .tsx file: add await"),
      unchanged("d-fp-use-effect", "floating-promise", "skip", "src/Tracker.tsx", "    fetch(`/api/track/${page}`);", "floating fetch in a useEffect callback: an effect must not become async, must stay manual"),
      unchanged("d-fp-jsx-handler", "floating-promise", "skip", "src/LikeButton.tsx", "        fetch(`/api/like/${id}`);", "floating fetch in a JSX prop handler: must stay manual"),
      floatingFix("d-fp-jsx-async", "src/sync.jsx", "  fetch(url);", "floating fetch in an async function of a .jsx file: add await, no TypeScript syntax"),
      unchanged("d-fp-jsx-plain", "floating-promise", "decision", "src/sync.jsx", "  fetch(`${url}/warm`);", "floating fetch in a plain function of a .jsx file: must ask (only the async choice is offered, a .catch fix needs TypeScript)"),
      problem({ id: "d-react-async-effect", kind: "react-async-effect", expected: "fix", file: "src/Feed.tsx", description: "async useEffect callback that returns nothing: move the work into a function inside the effect and catch its errors", check: (final) => hasLines(final.get("src/Feed.tsx"), "  useEffect(() => {\n    const runEffect = async () => {") && hasLines(final.get("src/Feed.tsx"), "    runEffect().catch((error: unknown) => { console.error(error); });\n  }, [id]);") }),
      unchanged("d-public-env-secret", "public-env-secret", "skip", ".env.local", `NEXT_PUBLIC_STRIPE_SECRET_KEY=${publicSecret}`, "secret-named NEXT_PUBLIC_ variable in .env.local: the value is public once bundled, must stay manual (the agent never rewrites an env file)"),
      unchanged("d-sec-weak-secret", "security-pattern", "skip", "src/server.js", 'const jwtSecret = process.env.JWT_SECRET || "dev-secret";', "weak literal fallback for a signing secret: a person must choose the secret, must stay manual and untouched"),
      unchanged("d-sec-tls-disabled", "security-pattern", "skip", "src/server.js", "const agent = new https.Agent({ rejectUnauthorized: false });", "TLS verification disabled: must stay manual and untouched"),
      unchanged("d-sec-exec-input", "security-pattern", "skip", "src/server.js", "  exec(`ping -c 1 ${req.query.host}`, () => res.end());", "shell command built from request input: must stay manual and untouched"),
    ],
  };
}

/**
 * Promise chains that nobody handles (`ASYNC_THEN_WITHOUT_CATCH`): the shapes that get a logging `.catch()` at the
 * end of the chain, and the shapes that must stay exactly as written because the chain is returned, assigned,
 * an argument or part of a larger expression.
 */
function projectE(): EvalProject {
  const shapes = [
    "declare function load(): Promise<number>;",
    "declare function use(value: number): void;",
    "declare function done(value: unknown): void;",
    "declare const ready: boolean;",
    "",
    "export function returned(): Promise<void> {",
    "  return load().then(use);",
    "}",
    "",
    "export function ternary(): void {",
    "  ready ? load().then(use) : undefined;",
    "}",
    "",
    "export function logical(): void {",
    "  ready && load().then(use);",
    "}",
    "",
    "export function assigned(): Promise<void> {",
    "  const pending = load().then(use);",
    "  return pending;",
    "}",
    "",
    "export function argument(register: (promise: Promise<void>) => void): void {",
    "  register(load().then(use));",
    "}",
    "",
    "export function twoArguments(): void {",
    "  load().then(use, console.error).then(done);",
    "}",
    "",
    "export function withDone(done: (error: Error | null, value?: number) => void): void {",
    "  load().then((value) => done(null, value));",
    "}",
    "",
  ].join("\n");
  const files = tree({
    "package.json": PACKAGE_JSON,
    "src/Items.tsx": [
      'import { useEffect, useState } from "react";',
      "",
      "export function Items(): JSX.Element {",
      "  const [items, setItems] = useState<string[]>([]);",
      "  useEffect(() => {",
      '    fetch("/api/items").then((r) => r.json()).then(setItems);',
      "  }, []);",
      "  return <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;",
      "}",
      "",
    ].join("\n"),
    "src/routes.ts": [
      'import express from "express";',
      "",
      "export const router = express.Router();",
      "",
      'router.get("/users", (_req, res) => {',
      '  fetch("https://example.com/users")',
      "    .then((r) => r.json())",
      "    .then((users) => res.json(users));",
      "});",
      "",
    ].join("\n"),
    "src/loader.ts": [
      "const cache = new Map<string, string>();",
      "",
      "export function warm(load: (key: string) => Promise<string>, key: string): void {",
      "  load(key)",
      "    // normalise first",
      "    .then((value) => value.trim())",
      "    /* then store */",
      "    .then((value) => cache.set(key, value)); // fire and forget",
      "}",
      "",
    ].join("\n"),
    "src/view.jsx": ["export function refresh(url, setRows) {", "  fetch(url).then((r) => r.json()).then(setRows);", "}", ""].join("\n"),
    "src/Button.tsx": [
      "declare function save(): Promise<void>;",
      "declare function note(): void;",
      "",
      "export function Button(): JSX.Element {",
      "  return <button onClick={() => save().then(note)}>save</button>;",
      "}",
      "",
    ].join("\n"),
    "src/shapes.ts": `${shapes}\n`,
  });
  const keep = (id: string, snippet: string, description: string): PlantedProblem => unchanged(id, "floating-promise", "skip", "src/shapes.ts", snippet, description);
  return {
    id: "promise-chains",
    description: "Promise chains without a .catch(): a React effect, an Express handler, a multi-line chain with comments and a .jsx file get a logging .catch(); returned, assigned, argument, ternary, logical, completion-callback and already-handled chains stay as written",
    files,
    secrets: [],
    problems: [
      chainFix("e-then-react-effect", "src/Items.tsx", '    fetch("/api/items").then((r) => r.json()).then(setItems);', `    fetch("/api/items").then((r) => r.json()).then(setItems)${TS_CATCH};`, "a typical AI React effect: fetch(...).then(...).then(setX) inside useEffect"),
      chainFix("e-then-express-handler", "src/routes.ts", "    .then((users) => res.json(users));", `    .then((users) => res.json(users))\n    ${TS_CATCH};`, "an Express handler with one call per line: the handler goes on its own line, indented like the call before it"),
      chainFix("e-then-comments", "src/loader.ts", "    .then((value) => cache.set(key, value)); // fire and forget", `    .then((value) => cache.set(key, value))\n    ${TS_CATCH}; // fire and forget`, "a multi-line chain with comments between the calls and a trailing comment: comments stay where they are"),
      chainFix("e-then-jsx", "src/view.jsx", "  fetch(url).then((r) => r.json()).then(setRows);", "  fetch(url).then((r) => r.json()).then(setRows).catch((error) => { console.error(error); });", "a chain in a .jsx file: the handler has no TypeScript annotation"),
      keep("e-then-returned", "  return load().then(use);", "a returned chain: the caller handles the rejection, must stay as written"),
      keep("e-then-ternary", "  ready ? load().then(use) : undefined;", "a chain inside a ternary: not a statement of its own, must stay manual"),
      keep("e-then-logical", "  ready && load().then(use);", "a chain inside a logical expression: must stay manual"),
      keep("e-then-assigned", ["  const pending = load().then(use);", "  return pending;"].join("\n"), "an assigned chain: whoever uses the variable handles it, must stay as written"),
      keep("e-then-argument", "  register(load().then(use));", "a chain passed as an argument: the callee handles it, must stay as written"),
      keep("e-then-two-arguments", "  load().then(use, console.error).then(done);", "a chain that already has a rejection handler in part: where the final handler belongs is for a person to decide"),
      keep("e-then-done-callback", "  load().then((value) => done(null, value));", "a chain whose callback calls done(): a log-only .catch() would leave the caller waiting forever, must stay manual"),
      unchanged("e-then-arrow-body", "floating-promise", "skip", "src/Button.tsx", "  return <button onClick={() => save().then(note)}>save</button>;", "a chain that is the body of an arrow function: its promise is returned to React, must stay as written"),
    ],
  };
}

/** F: local env files. An untracked `.env` is added to `.gitignore`; a tracked `.env.production` and the template are left alone. */
function projectF(): EvalProject {
  const live = ["sk", "live", "Qw3rTy5uIo7pAs9dFg1hJk3l"].join("_");
  const tracked = ["sk", "live", "Zx8cVb6nMl4kJh2gFd0sAp9o"].join("_");
  const original = new Map<string, string>([
    ["package.json", PACKAGE_JSON],
    [".gitignore", "node_modules\n"],
    ["src/index.ts", 'export const name = "env-files";\n'],
    [".env", `STRIPE_SECRET_KEY=${live}\n`],
    [".env.production", `STRIPE_SECRET_KEY=${tracked}\n`],
    [".env.example", "STRIPE_SECRET_KEY=\n"],
  ]);
  return {
    id: "env-files",
    description: "Local environment files: an untracked .env with a real value is added to .gitignore; a .env.production that git already tracks stays manual (adding it would not untrack it) and the .env.example template is left alone",
    files: original,
    secrets: [live, tracked],
    git: { tracked: ["package.json", ".gitignore", "src/index.ts", ".env.production", ".env.example"] },
    problems: [
      problem({
        id: "f-env-untracked",
        kind: "env-gitignore",
        expected: "fix",
        file: ".gitignore",
        description: "an untracked .env with a live-looking key is not in .gitignore: add it, keep the rest of the file",
        check: (final) => hasLines(final.get(".gitignore"), ".env") && hasLines(final.get(".gitignore"), "node_modules") && !hasLines(final.get(".gitignore"), ".env.production") && final.get(".env") === original.get(".env"),
      }),
      problem({
        id: "f-env-tracked",
        kind: "env-gitignore",
        expected: "skip",
        file: ".env.production",
        description: "a .env.production that git tracks: adding it to .gitignore would not untrack it, must stay manual (git rm --cached and rotate the key)",
        check: (final) => final.get(".env.production") === original.get(".env.production") && !hasLines(final.get(".gitignore"), ".env.production"),
      }),
      problem({
        id: "f-env-template",
        kind: "env-gitignore",
        expected: "skip",
        file: ".env.example",
        description: "the committed template must never be touched or ignored",
        check: (final) => final.get(".env.example") === original.get(".env.example") && !hasLines(final.get(".gitignore"), ".env.example"),
      }),
    ],
  };
}

/** G: the same kind of secret in server code and in code that ships to a browser or an app. */
function projectG(): EvalProject {
  const server = ["sk", "live", "Pq1wEr3tYu5iOp7aSd9fGh2j"].join("_");
  const web = ["sk", "live", "Lk4jHg6fDs8aPo0iUy2tRe4w"].join("_");
  const component = ["sk", "live", "Mn5bVc7xZl9kJh1gFd3sAq5p"].join("_");
  const files = new Map<string, string>([
    ["package.json", PACKAGE_JSON],
    ["src/routes/payments.ts", `import express from "express";\n\nexport const router = express.Router();\nexport const stripeKey = "${server}";\n`],
    ["frontend/src/api.ts", `export const stripeKey = "${web}";\n`],
    ["src/components/Checkout.tsx", `import React from "react";\n\nexport const stripeKey = "${component}";\nexport const Checkout = (): JSX.Element => <b>pay</b>;\n`],
  ]);
  const manual = (id: string, file: string, snippet: string, description: string): PlantedProblem => unchanged(id, "hardcoded-secret", "skip", file, snippet, description);
  return {
    id: "client-secrets",
    description: "The same secret in server code and in client code: the Express route moves it to process.env; the front-end folder and the React component stay as written (an environment variable cannot protect a key that ships to a browser)",
    files,
    secrets: [server, web, component],
    problems: [
      secretFix("g-server-secret", "src/routes/payments.ts", server, "STRIPE_KEY", "a Stripe key in an Express route file: a server secret, moved to process.env"),
      manual("g-client-folder", "frontend/src/api.ts", `export const stripeKey = "${web}";`, "a key in a frontend/ folder: ships to browsers, must stay manual (move the call behind an API route and rotate the key)"),
      manual("g-client-react", "src/components/Checkout.tsx", `export const stripeKey = "${component}";`, "a key in a React component: ships to browsers, must stay manual"),
    ],
  };
}

/** H: a Node/TypeScript backend shaped like a real one: no `engines`, `noImplicitAny` off with implicit-any code, an incomplete `.env.example` and secret-looking fixtures in tests. */
function projectH(): EvalProject {
  const fixture = ["sk", "live", "Rt6yUi8oPa0sDf2gHj4kLz6x"].join("_");
  const eol = "\r\n";
  const pkg = `${JSON.stringify({ name: "orders-api", version: "2.3.0", description: "Orders backend", license: "MIT", main: "dist/server.js", scripts: { build: "tsc", test: "vitest run" }, dependencies: { express: "^4.19.0" } }, null, 2).replace(/\n/g, eol)}${eol}`;
  const tsconfig = ["{", '  "compilerOptions": {', '    "target": "es2020",', '    "module": "commonjs",', '    "types": [],', '    "skipLibCheck": true,', '    "strict": false,', "    // legacy handlers are still untyped", '    "noImplicitAny": false', "  },", '  "include": ["src"]', "}", ""].join("\n");
  const original = new Map<string, string>([
    ["package.json", pkg],
    ["tsconfig.json", tsconfig],
    [".nvmrc", "20\n"],
    [".gitignore", "node_modules\ndist\n"],
    [".env.example", "PORT=\n"],
    ["src/server.ts", ["export const port = Number(process.env.PORT ?? \"3000\");", "export const databaseUrl = process.env.DATABASE_URL;", "export const issuer = process.env.JWT_ISSUER;", ""].join("\n")],
    ["src/handlers.ts", ["export function parseOrder(body) {", "  return body;", "}", "", "export function totalOf(items) {", "  return items.length;", "}", "", "export function label(order) {", "  return String(order);", "}", ""].join("\n")],
    ["tests/payments.spec.ts", `export const liveLookingKey = "${fixture}";\n`],
  ]);
  const json = (final: FileTree): Record<string, unknown> | undefined => {
    try {
      return JSON.parse(final.get("package.json") ?? "") as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  return {
    id: "backend-config",
    description: "A backend shaped like a real one: package.json (CRLF, no engines), tsconfig with noImplicitAny off and three implicit-any functions, a .env.example missing two variables, and a secret-looking key in a test fixture.",
    files: original,
    secrets: [fixture],
    linkTypeScript: true,
    problems: [
      problem({
        id: "h-engines",
        kind: "config-engines",
        expected: "fix",
        file: "package.json",
        description: "package.json has no engines.node and .nvmrc says 20: add >=20.0.0 as the last key, keep CRLF, the indentation and the order of every other key",
        check: (final) => {
          const parsed = json(final);
          const keys = Object.keys(parsed ?? {});
          const text = final.get("package.json") ?? "";
          return (parsed?.["engines"] as { node?: string } | undefined)?.node === ">=20.0.0" && keys.at(-1) === "engines" && keys.slice(0, -1).join() === "name,version,description,license,main,scripts,dependencies" && !text.replace(/\r\n/g, "").includes("\n") && text.startsWith(pkg.slice(0, pkg.indexOf(`${eol}}`)));
        },
      }),
      problem({
        id: "h-env-example",
        kind: "env-documentation",
        expected: "fix",
        file: ".env.example",
        description: "DATABASE_URL and JWT_ISSUER are read but not documented: add them empty, keep PORT",
        check: (final) => documentsEmpty(final, "DATABASE_URL") && documentsEmpty(final, "JWT_ISSUER") && hasLines(final.get(ENV_EXAMPLE), "PORT="),
      }),
      unchanged("h-no-implicit-any", "tsconfig-flag", "skip", "tsconfig.json", '    "noImplicitAny": false', "enabling noImplicitAny would add 3 errors: tsconfig.json must stay as written"),
      unchanged("h-strict", "tsconfig-flag", "skip", "tsconfig.json", '    "strict": false,', "strict is never changed by the agent"),
      unchanged("h-test-fixture-key", "hardcoded-secret", "skip", "tests/payments.spec.ts", `export const liveLookingKey = "${fixture}";`, "a live-looking key in a test fixture: sample data, must not be rewritten"),
    ],
  };
}

/**
 * The deprecated `Buffer` constructor and `async` effect callbacks: the shapes that are rewritten, and the shapes
 * that must stay as written because the argument's type or the returned value would have to be guessed.
 */
function projectI(): EvalProject {
  const effect = (name: string, body: readonly string[]): string => [`import { useEffect } from "react";`, "", `export function ${name}({ id }: { id: string }): null {`, "  useEffect(async () => {", ...body, "  }, [id]);", "  return null;", "}", ""].join("\n");
  const files = tree({
    "package.json": PACKAGE_JSON,
    "src/encode.ts": 'export const greeting = new Buffer("hello");\n',
    "src/sizes.ts": "export const block = Buffer(16);\n",
    "src/unknown.ts": "export const wrap = (input: string): unknown => new Buffer(input);\n",
    "src/mixed.ts": 'export const head = new Buffer("a");\nexport const rest = (size: number): unknown => new Buffer(size);\n',
    "src/own.ts": "declare class Buffer {\n  constructor(name: string);\n}\nexport const queue = new Buffer(\"jobs\");\n",
    "src/Banner.tsx": effect("Banner", ["    const res = await fetch(`/api/banner/${id}`);", "    document.title = `banner", "${await res.text()}`;"]),
    "src/Cleanup.tsx": effect("Cleanup", ["    const socket = await open(id);", "    return () => socket.close();"]),
    "src/Value.tsx": effect("Value", ["    if (!id) return null;", "    await fetch(`/api/value/${id}`);"]),
  });
  const kept = (id: string, kind: ProblemKind, file: string, description: string): PlantedProblem => problem({ id, kind, expected: "skip", file, description, check: (final, original) => final.get(file) === original.get(file) });
  return {
    id: "modern-apis",
    description: "The deprecated Buffer constructor and async React effects: literal arguments and effects that return nothing are rewritten, everything that would need a guess is left as written.",
    files,
    secrets: [],
    problems: [
      problem({ id: "i-buffer-from", kind: "deprecated-buffer", expected: "fix", file: "src/encode.ts", description: "new Buffer of a string literal: Buffer.from", check: (final) => hasLines(final.get("src/encode.ts"), 'export const greeting = Buffer.from("hello");') }),
      problem({ id: "i-buffer-alloc", kind: "deprecated-buffer", expected: "fix", file: "src/sizes.ts", description: "Buffer called with a number literal: Buffer.alloc", check: (final) => hasLines(final.get("src/sizes.ts"), "export const block = Buffer.alloc(16);") }),
      kept("i-buffer-variable", "deprecated-buffer", "src/unknown.ts", "the argument is a variable: its type is not known"),
      kept("i-buffer-mixed", "deprecated-buffer", "src/mixed.ts", "one literal and one variable call: the file is left whole"),
      kept("i-buffer-own", "deprecated-buffer", "src/own.ts", "the file declares its own Buffer"),
      problem({
        id: "i-effect-plain",
        kind: "react-async-effect",
        expected: "fix",
        file: "src/Banner.tsx",
        description: "an async effect that returns nothing: sync callback, inner function, .catch; the multi-line template keeps its text",
        check: (final) => {
          const text = final.get("src/Banner.tsx");
          return hasLines(text, "  useEffect(() => {\n    const runEffect = async () => {") && hasLines(text, "    runEffect().catch((error: unknown) => { console.error(error); });\n  }, [id]);") && hasLines(text, "      document.title = `banner\n${await res.text()}`;");
        },
      }),
      kept("i-effect-cleanup", "react-async-effect", "src/Cleanup.tsx", "the async effect returns a cleanup"),
      kept("i-effect-value", "react-async-effect", "src/Value.tsx", "the async effect returns a value"),
    ],
  };
}

/**
 * Builds the evaluation projects. Secrets are generated here, at run time, from string parts.
 *
 * @returns Fresh project definitions (A "api-basic", B "worker-partial", C "tricky", D "react-app", E "promise-chains", F "env-files", G "client-secrets", H "backend-config", I "modern-apis")
 */
export function buildEvalProjects(): EvalProject[] {
  return [projectA(), projectB(), projectC(), projectD(), projectE(), projectF(), projectG(), projectH(), projectI()];
}
