/**
 * Product facts shown on the site. Every entry names the file in the Muraqib repository it was checked
 * against, so drift can be found by reading that file. Facts describe the @muraqib/core 1.11.0.
 */

export const PACKAGE = {
  name: "@muraqib/core",
  version: "1.11.0",
  license: "ISC",
  node: ">=20.12.0",
  repository: "https://github.com/Muraqib-Core/muraqib",
  npm: "https://www.npmjs.com/package/@muraqib/core",
} as const;

export interface InstallOption {
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly note: string;
}

/** Source: README.md "Install in 30 seconds"; the -p requirement follows from package.json "bin" having two entries. */
export const INSTALL_OPTIONS: readonly InstallOption[] = [
  {
    id: "dev-dependency",
    label: "Add to project",
    command: "npm i -D @muraqib/core && npx -p @muraqib/core muraqib audit",
    note: "Installs as a dev dependency, then audits the current folder.",
  },
  {
    id: "one-off",
    label: "Run once",
    command: "npx -p @muraqib/core muraqib audit",
    note: "The -p is required: the package ships two commands (muraqib and muraqib-agent), so npx cannot pick one.",
  },
];

export type Severity = "critical" | "error" | "warning" | "info";

export interface GuardSummary {
  readonly name: string;
  readonly looksFor: string;
  readonly severities: readonly Severity[];
  /** Shown instead of severity marks when the severity depends on the rule. */
  readonly severityNote?: string;
}

export interface GuardGroup {
  readonly title: string;
  readonly guards: readonly GuardSummary[];
}

/**
 * The 12 modules a plain `muraqib audit` runs, grouped for reading.
 * Source: README.md "What it checks", docs/REFERENCE.md (generated from the guard classes), and the module list
 * of a real 1.11.0 run on examples/demo-app ("Modules: 12 ran").
 */
export const DEFAULT_GUARDS: readonly GuardGroup[] = [
  {
    title: "Security",
    guards: [
      {
        name: "secret-guard",
        looksFor: "Hardcoded secrets, in source and in staged lines",
        severities: ["critical", "warning"],
      },
      {
        name: "security-patterns-guard",
        looksFor:
          "eval, shell and SQL built from request input; disabled TLS, weak signing secrets, SSRF, open redirects, XSS, weak password hashing, unsafe session cookies",
        severities: ["error", "warning"],
      },
      {
        name: "env-docs-guard",
        looksFor: "Variables read in source but missing from .env.example",
        severities: ["warning"],
      },
    ],
  },
  {
    title: "Code",
    guards: [
      {
        name: "async-guard",
        looksFor: "Floating promises, missing await, callback hell",
        severities: ["error", "warning"],
      },
      {
        name: "dead-code-guard",
        looksFor: "Empty functions, unreachable branches, unused exports",
        severities: ["warning", "info"],
      },
      {
        name: "react-guard",
        looksFor: "An async callback given to useEffect",
        severities: ["warning"],
      },
    ],
  },
  {
    title: "Dependencies",
    guards: [
      {
        name: "dependency-guard",
        looksFor: "Circular imports, duplicate and outdated packages, deprecated APIs",
        severities: ["warning", "info"],
      },
      {
        name: "compatibility-guard",
        looksFor: "Node engine ranges, end-of-life runtimes, peer dependencies, deprecated packages",
        severities: ["error", "warning"],
      },
    ],
  },
  {
    title: "Config & infrastructure",
    guards: [
      {
        name: "config-guard",
        looksFor: "Config and env files: missing or invalid values, unsafe settings, missing package.json fields",
        severities: ["critical", "error", "warning", "info"],
      },
      {
        name: "docker-guard",
        looksFor: "Dockerfile, compose and .dockerignore rules",
        severities: [],
        severityNote: "varies by rule",
      },
    ],
  },
  {
    title: "Assets & runtime",
    guards: [
      {
        name: "image-guard",
        looksFor: "Oversized images and non-optimal formats",
        severities: ["warning"],
      },
      {
        name: "memory-guard",
        looksFor: "Heap, RSS and external memory of the Muraqib process itself",
        severities: ["critical", "error", "warning"],
      },
    ],
  },
];

/** Source: README.md "What it checks" (opt-in or URL-based). */
export const OPT_IN_GUARDS: readonly string[] = [
  "sql-injection-guard",
  "bundle-budget-guard",
  "security-guard",
  "network-latency-guard",
  "http-optimizer-guard",
  "render-blocking-guard",
  "cache-performance-guard",
  "env-guard",
];

/** Source: README.md "Limitations" and "Positioning"; docs/limitations.md. */
export const BOUNDARIES: readonly string[] = [
  "Analysis is lexical (regex-based), not data flow: a value that reaches eval or SQL through another function or file is not seen. The opt-in sql-injection-guard follows request input to SQL within one file.",
  "Node.js, TypeScript and JavaScript only. Vue, Svelte and Angular templates are not analysed.",
  "How many real problems it misses has not been measured.",
  "It complements ESLint, CodeQL and npm audit. It does not replace them.",
];

export interface WorkflowStage {
  readonly stage: string;
  readonly command: string;
  readonly result: string;
}

/** Source: README.md "Fits where you work"; src/hooks (pre-commit scans staged lines only). */
export const WORKFLOW: readonly WorkflowStage[] = [
  {
    stage: "Write",
    command: "muraqib agent -p .",
    result: "A deterministic JSON report for your AI assistant: issues sorted by severity, with stable ids.",
  },
  {
    stage: "Commit",
    command: "muraqib hook install",
    result: "A pre-commit hook scans only the lines you stage and blocks credentials that are almost certainly real.",
  },
  {
    stage: "Review",
    command: 'muraqib audit --report -o "$GITHUB_STEP_SUMMARY"',
    result: "A Markdown scorecard (0–100, graded A–F) in the CI job summary.",
  },
  {
    stage: "Ship",
    command: "muraqib audit --no-interactive",
    result: "The exit code gates the build: critical or error findings fail it.",
  },
];

export interface ExitCode {
  readonly code: string;
  readonly meaning: string;
}

/** Exit codes of `muraqib audit`. Source: README.md "Exit codes", src/core/audit-exit-code.ts and src/shared/usage-error.ts. */
export const EXIT_CODES: readonly ExitCode[] = [
  { code: "0", meaning: "No blocking findings. Warnings and info do not fail the run." },
  { code: "1", meaning: "At least one finding at or above --fail-on (default error: critical or error), or a scan-layer finding that blocks." },
  { code: "2", meaning: "Usage error: an unknown option or command, or an invalid --fail-on value. Nothing is audited." },
  { code: "3", meaning: "A scanner failed, so the result is not reliable. Takes precedence over 1." },
  { code: "130", meaning: "Interactive mode (-i) cancelled." },
];

/** Source: .github/workflows/audit.yml excerpt quoted in README.md. */
export const CI_STEP = `- name: Muraqib audit
  run: npx -p @muraqib/core muraqib audit --no-interactive --report -o "$GITHUB_STEP_SUMMARY"`;
