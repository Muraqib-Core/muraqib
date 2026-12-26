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

/** Address blocks no public server lives in: private, loopback, link-local, carrier NAT, documentation, benchmarks, multicast. */
const NON_PUBLIC_IPV4 = /^(?:0|10|127|22[4-9]|2[3-5]\d)\.|^192\.(?:168|0\.[02])\.|^172\.(?:1[6-9]|2\d|3[01])\.|^169\.254\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^198\.(?:1[89]|51\.100)\.|^203\.0\.113\./;

/** Last labels that are reserved, used inside private networks, or a Kubernetes or Compose name rather than a public domain. */
const NON_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  "local", "localhost", "localdomain", "internal", "intranet", "private", "lan", "home", "corp", "arpa", "test", "example", "invalid",
  "svc", "cluster", "docker", "consul", "service", "default", "prod", "production", "staging", "namespace", "node", "container",
]);

/** Domains that documentation and templates use for "your server here". */
const PLACEHOLDER_DOMAINS: ReadonlySet<string> = new Set([
  "example.com", "example.org", "example.net", "domain.com", "mydomain.com", "yourdomain.com", "host.com", "myhost.com", "hostname.com", "server.com", "myserver.com",
]);

/** A name of at least two labels, the last one starting with a letter: `db.shop.io` matches, `db` and `1.2` do not. */
const DOMAIN_NAME = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/**
 * Whether a host is certainly reachable from outside the project's own network: a public IP address or a full domain
 * name. Loopback hosts, private networks, names without a dot (Docker services), reserved suffixes (`.internal`,
 * `.local`) and documentation hosts (`example.com`, `your-server.com`) are not. In doubt the answer is false.
 *
 * @param hostname - Host without a port; IPv6 brackets allowed
 * @returns True for a public host
 */
export function isPublicHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$|\.$/g, "");
  // Global unicast IPv6 is 2000::/3; 2001:db8:: is documentation.
  if (host.includes(":")) return /^[23][0-9a-f]{3}:[0-9a-f:]+$/.test(host) && !host.startsWith("2001:db8:");
  if (/^[\d.]+$/.test(host)) {
    const octets = host.split(".");
    return octets.length === 4 && octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255) && !NON_PUBLIC_IPV4.test(host);
  }
  if (host.length > 253 || !DOMAIN_NAME.test(host)) return false;
  const labels = host.split(".");
  if (NON_PUBLIC_SUFFIXES.has(labels.at(-1) ?? "") || PLACEHOLDER_DOMAINS.has(labels.slice(-2).join("."))) return false;
  return !/(?:^|[.-])(?:your|my|example|placeholder)(?:[.-]|$)/.test(host);
}
