/**
 * SEC_TLS_DISABLED: TLS certificate verification turned off.
 *
 * Reported: `rejectUnauthorized: false` (https agents, `tls.connect`, `pg` `ssl`, axios, node-fetch, TypeORM...),
 * and `process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"` (also `'0'`, `0` and the `["..."]` form).
 *
 * Not reported: text in comments and strings; a setting behind an explicit opt-in or development-only condition
 * (`allowInsecureSsl ? { rejectUnauthorized: false } : ...`, `if (process.env.ALLOW_INSECURE) ...`,
 * `NODE_ENV !== "production" && ...`); `rejectUnauthorized: true` or a computed value.
 */
import { isBehindOptIn } from "./opt-in-guard.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

const REJECT_UNAUTHORIZED_FALSE = /\brejectUnauthorized\s*:\s*false\b/g;
const TLS_ENV_OFF = /\bprocess\s*\.\s*env\s*(?:\.\s*NODE_TLS_REJECT_UNAUTHORIZED|\[\s*["']NODE_TLS_REJECT_UNAUTHORIZED["']\s*\])\s*=\s*(?:"0"|'0'|`0`|0)(?![\w.])/g;

/** Reports the places that turn TLS verification off. */
export const tlsRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  const scan = (pattern: RegExp, detail: string): void => {
    for (const match of view.source.matchAll(pattern)) {
      if (!view.isCode(match.index) || isBehindOptIn(view, match.index)) continue;
      found.push({ code: "SEC_TLS_DISABLED", line: view.lineAt(match.index), detail });
    }
  };
  scan(REJECT_UNAUTHORIZED_FALSE, "rejectUnauthorized is false");
  scan(TLS_ENV_OFF, "NODE_TLS_REJECT_UNAUTHORIZED is set to 0");
  return found;
};
