import https from "node:https";
import http from "node:http";
import { getOsvConfig, type OsvConfig } from "../../config/osv.config.js";

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface OsvVulnerabilityEvent {
  introduced?: string;
  fixed?: string;
}

export interface OsvVulnerabilityRange {
  type: string;
  events?: OsvVulnerabilityEvent[];
}

export interface OsvVulnerabilityAffected {
  package?: {
    name: string;
    ecosystem: string;
  };
  ranges?: OsvVulnerabilityRange[];
  versions?: string[];
}

export interface OsvVulnerability {
  id: string;
  summary?: string;
  details?: string;
  affected?: OsvVulnerabilityAffected[];
}

export interface OsvResponse {
  vulns?: OsvVulnerability[];
}

export type OsvQueryResult =
  | { status: "success"; data: OsvResponse }
  | { status: "timeout"; error: string }
  | { status: "unavailable"; error: string }
  | { status: "error"; error: string };

/**
 * Query osv.
 *
 * @param packageName - Package name
 * @param version - Version
 * @returns Query osv result
 */
export function queryOsv(
  packageName: string,
  version: string
): Promise<OsvQueryResult> {
  let osvConfig: OsvConfig;
  try {
    osvConfig = getOsvConfig();
  } catch (err) {
    return Promise.resolve({ status: "unavailable", error: err instanceof Error ? err.message : String(err) });
  }

  return new Promise((resolve) => {
    const postData = JSON.stringify({
      version,
      package: {
        name: packageName,
        ecosystem: "npm",
      },
    });

    const options = {
      hostname: osvConfig.hostname,
      port: osvConfig.port,
      path: osvConfig.path,
      method: "POST",
      timeout: osvConfig.timeout,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(postData),
        "User-Agent": osvConfig.userAgent,
      },
    };

    let isHandled = false;

    const requestModule = osvConfig.protocol === "http:" ? http : https;
    const req = requestModule.request(options, (res) => {
      const chunks: Buffer[] = [];
      let received = 0;

      res.on("data", (chunk: Buffer) => {
        if (isHandled) return;
        received += chunk.length;
        if (received > MAX_RESPONSE_BYTES) {
          isHandled = true;
          req.destroy();
          resolve({ status: "error", error: `OSV response for ${packageName} exceeded the 5 MiB safety limit` });
          return;
        }
        chunks.push(chunk);
      });

      res.on("end", () => {
        if (isHandled) return;
        isHandled = true;

        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          resolve({
            status: "unavailable",
            error: `OSV service returned HTTP status ${res.statusCode}`,
          });
          return;
        }

        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as OsvResponse;
          resolve({ status: "success", data: parsed });
        } catch {
          resolve({
            status: "error",
            error: `Failed to parse OSV response for ${packageName}`,
          });
        }
      });
    });

    req.on("timeout", () => {
      if (isHandled) return;
      isHandled = true;
      req.destroy();
      resolve({
        status: "timeout",
        error: `OSV query timed out after ${osvConfig.timeout}ms for ${packageName}`,
      });
    });

    req.on("error", (err) => {
      if (isHandled) return;
      isHandled = true;
      resolve({
        status: "unavailable",
        error: `Network error connecting to OSV API: ${err.message}`,
      });
    });

    req.write(postData);
    req.end();
  });
}

/** A package and version to look up. */
export interface OsvPackageVersion {
  name: string;
  version: string;
}

/** Which of the asked packages have advisories; `unsupported` means the endpoint has no batch query. */
export type OsvBatchResult =
  | { status: "success"; vulnerable: boolean[] }
  | { status: "unsupported" }
  | { status: "timeout" | "unavailable" | "error"; error: string };

/** OSV accepts at most this many queries in one batch. */
const BATCH_SIZE = 1000;

/** Statuses that mean the server has no such endpoint, as opposed to a failing one. */
const NO_ENDPOINT_STATUSES = new Set([400, 404, 405, 501]);

function postBatch(config: OsvConfig, packages: readonly OsvPackageVersion[]): Promise<OsvBatchResult> {
  const postData = JSON.stringify({
    queries: packages.map(({ name, version }) => ({ version, package: { name, ecosystem: "npm" } })),
  });
  return new Promise((resolve) => {
    const requestModule = config.protocol === "http:" ? http : https;
    const req = requestModule.request(
      {
        hostname: config.hostname,
        port: config.port,
        path: config.path.replace(/\/query$/, "/querybatch"),
        method: "POST",
        timeout: config.timeout,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
          "User-Agent": config.userAgent,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let received = 0;
        res.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_RESPONSE_BYTES) {
            resolve({ status: "error", error: "OSV batch response exceeded the 5 MiB safety limit" });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const code = res.statusCode ?? 0;
          if (NO_ENDPOINT_STATUSES.has(code)) return resolve({ status: "unsupported" });
          if (code < 200 || code >= 300) {
            return resolve({ status: "unavailable", error: `OSV service returned HTTP status ${code}` });
          }
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { results?: Array<{ vulns?: unknown[] }> };
            const results = parsed.results;
            if (!Array.isArray(results) || results.length !== packages.length) return resolve({ status: "unsupported" });
            resolve({ status: "success", vulnerable: results.map((r) => (r.vulns?.length ?? 0) > 0) });
          } catch {
            resolve({ status: "error", error: "Failed to parse OSV batch response" });
          }
        });
      }
    );
    req.on("timeout", () => {
      resolve({ status: "timeout", error: `OSV batch query timed out after ${config.timeout}ms` });
      req.destroy();
    });
    req.on("error", (err) => resolve({ status: "unavailable", error: `Network error connecting to OSV API: ${err.message}` }));
    req.write(postData);
    req.end();
  });
}

/**
 * Asks OSV which packages have any advisory, in batches, so that a whole lockfile costs a few requests.
 *
 * @param packages - Packages to look up
 * @returns One flag per package, in order
 */
export async function queryOsvBatch(packages: readonly OsvPackageVersion[]): Promise<OsvBatchResult> {
  let config: OsvConfig;
  try {
    config = getOsvConfig();
  } catch (err) {
    return { status: "unavailable", error: err instanceof Error ? err.message : String(err) };
  }
  if (!config.path.endsWith("/query")) return { status: "unsupported" };

  const vulnerable: boolean[] = [];
  for (let start = 0; start < packages.length; start += BATCH_SIZE) {
    const result = await postBatch(config, packages.slice(start, start + BATCH_SIZE));
    if (result.status !== "success") return result;
    vulnerable.push(...result.vulnerable);
  }
  return { status: "success", vulnerable };
}
