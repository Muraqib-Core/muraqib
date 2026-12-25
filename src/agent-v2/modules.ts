/**
 * The audit modules `muraqib-agent plan --module <name>` can select. They are the guards the v1 audit
 * runs for a project folder; `tests/unit/agent-v2/modules.spec.ts` compares this list with a real audit,
 * so it fails when v1 adds, renames or removes a module.
 */
export const KNOWN_MODULES: readonly string[] = [
  "async-guard",
  "compatibility-guard",
  "config-guard",
  "dead-code-guard",
  "dependency-guard",
  "docker-guard",
  "env-docs-guard",
  "image-guard",
  "memory-guard",
  "react-guard",
  "secret-guard",
  "security-patterns-guard",
];

/**
 * Checks `--module` values the way the v1 audit reads them: a value is a case-insensitive part of a module
 * name (`secret` selects `secret-guard`). A value that matches no module would run nothing and print an
 * empty "pass", so it is an error instead.
 *
 * @param values - The `--module` values as typed
 * @returns A usage error that names the valid modules, or `undefined` when every value matches one
 */
export function unknownModuleMessage(values: readonly string[], known: readonly string[] = KNOWN_MODULES): string | undefined {
  const unknown = values.filter((value) => {
    const wanted = value.trim().toLowerCase();
    return wanted === "" || !known.some((name) => name.includes(wanted));
  });
  if (unknown.length === 0) return undefined;
  const label = unknown.length === 1 ? "module" : "modules";
  return `Unknown ${label}: ${unknown.map((v) => (v.trim() === "" ? '""' : v)).join(", ")}. Valid modules: ${known.join(", ")} (a part of a name works, for example "secret")`;
}
