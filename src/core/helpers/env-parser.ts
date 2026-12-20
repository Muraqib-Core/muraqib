/**
 * Environment file parsing helpers.
 * Extracted to reduce config-guard.ts bundle size.
 */

/** Matches `.env`, `.env.local`, `.env.production`, ... */
export const ENV_FILE_PATTERN = /^\.env(?:\..+)?$/;
/**
 * Matches templates that are meant to be committed, such as `.env.example`, and a template variant named with a `-` or
 * `_` suffix (`.env.example-e2e`, `.env.sample_ci`).
 * Accepts ".env.example", ".env.example-e2e"; rejects ".env", ".env.local", ".env.examples".
 */
export const ENV_TEMPLATE_PATTERN = /\.(?:example|sample|template|dist|defaults?)(?:[-_][\w.-]{1,32})?$/i;

export interface EnvEntry {
  key: string;
  value: string;
}

function findClosingQuote(text: string, quote: string): number {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && quote !== "'") {
      i++;
      continue;
    }
    if (ch === quote) return i;
  }
  return -1;
}

/**
 * Parse env entries.
 *
 * @param content - Content
 * @returns Parse env entries result
 */
export function parseEnvEntries(content: string): EnvEntry[] {
  const entries: EnvEntry[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;

    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/);
    const key = match?.[1];
    if (!key) continue;
    const rest = match?.[2] ?? "";

    const quote = rest[0];
    if (quote === '"' || quote === "'" || quote === "`") {
      let body = rest.slice(1);
      let closing = findClosingQuote(body, quote);
      let lastLine = i;
      while (closing < 0 && lastLine + 1 < lines.length && lastLine - i < 100) {
        lastLine++;
        body += `\n${lines[lastLine] ?? ""}`;
        closing = findClosingQuote(body, quote);
      }
      if (closing >= 0) {
        entries.push({ key, value: body.slice(0, closing) });
        i = lastLine;
      } else {
        entries.push({ key, value: rest.slice(1) });
      }
      continue;
    }

    entries.push({ key, value: rest.replace(/\s+#.*$/, "").trim() });
  }

  return entries;
}
