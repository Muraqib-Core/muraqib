/** The deprecated Node APIs `dependency-guard` looks for. */

interface DeprecatedPattern {
  id: string;
  /** The API as the message names it. */
  api: string;
  pattern: RegExp;
  suggestion: string;
  /** Module specifiers whose import is itself deprecated (checked on the unmasked specifier list). */
  modules?: readonly string[];
  /** `info` for an API that Node documents as legacy but not deprecated (default `warning`). */
  severity?: "warning" | "info";
}

export const DEPRECATED_PATTERNS: DeprecatedPattern[] = [
  { id: "url.parse", api: "url.parse", pattern: /(?<![.\w$])url\.parse\b/, suggestion: "Use new URL() constructor instead" },
  {
    id: "querystring", api: "querystring",
    pattern: /(?<![.\w$])querystring\.(?:parse|stringify|escape|unescape)\b/,
    suggestion: "Use URLSearchParams instead",
    modules: ["querystring", "node:querystring"],
    // Node documents `querystring` as Legacy ("still maintained, new code should use URLSearchParams"), not as deprecated.
    severity: "info",
  },
  { id: "createDecipher", api: "crypto.createDecipher", pattern: /\bcrypto\.createDecipher\b/, suggestion: "Use crypto.createDecipheriv instead" },
  { id: "new-buffer", api: "new Buffer()", pattern: /\bnew\s+Buffer\s*\(/, suggestion: "Use Buffer.from() or Buffer.alloc() explicitly" },
  {
    id: "buffer-call", api: "Buffer()",
    pattern: /(?<!\bnew\s+)(?<![.\w$])\bBuffer\s*\(/,
    suggestion: "Avoid calling Buffer() as a function; use Buffer.from/alloc",
  },
  { id: "fs.exists", api: "fs.exists", pattern: /\bfs\.exists\s*\(/, suggestion: "Use fs.existsSync or fs.promises.access instead" },
  { id: "process.binding", api: "process.binding", pattern: /\bprocess\.binding\b/, suggestion: "Deprecated internal API" },
  { id: "dirname", api: "__dirname", pattern: /__dirname\b/, suggestion: "Use import.meta.url with fileURLToPath instead (ESM)" },
  { id: "require", api: "require()", pattern: /(?<![.\w$])require\s*\(/, suggestion: "Use dynamic import() instead (ESM)" },
];

/**
 * A deprecated-API message as releases up to 1.9.1 wrote it, with the regular expression where the API name is now.
 * Baseline fingerprints are computed from this form, so a committed baseline keeps matching.
 *
 * @param message - Message of a `DEPENDENCY_DEPRECATED_API` finding
 * @returns The earlier form, or the message unchanged when it names no known API
 */
export function legacyDeprecatedApiMessage(message: string): string {
  const used = DEPRECATED_PATTERNS.find((dp) => message.includes(`: ${dp.api} -> ${dp.suggestion}`));
  return used === undefined ? message : message.replace(`: ${used.api} -> `, `: ${used.pattern} -> `);
}
