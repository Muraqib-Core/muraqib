/** Loopback host classification shared by the security and secret checks. Pure. */

/**
 * Whether a hostname (as produced by `new URL().hostname`, brackets allowed) is a loopback host:
 * `localhost`, `*.localhost`, `::1` / `[::1]` and the whole `127.0.0.0/8` block.
 *
 * @param hostname - Hostname to classify.
 * @returns True when plain HTTP to this host is acceptable (local development).
 */
export function isLocalHostname(hostname: string): boolean {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  const octets = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (octets === null) return false;
  return octets.slice(1).every((part) => Number(part) <= 255);
}
