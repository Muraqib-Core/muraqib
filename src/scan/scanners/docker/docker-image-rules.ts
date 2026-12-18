/**
 * Dockerfile base-image rules: end-of-life releases, mutable tags and root users.
 */

/**
 * Oldest release of an official image that still receives upstream security fixes, as [major, minor].
 * Review this table when upstream support windows change.
 */
const MIN_SUPPORTED: Record<string, readonly [number, number]> = {
  node: [22, 0],
  python: [3, 10],
  ubuntu: [22, 4],
  debian: [12, 0],
};

/** Returns "name:version" when the image is an official, end-of-life release; otherwise null. */
export function endOfLifeRelease(image: string): string | null {
  const match = /^(?:docker\.io\/)?(?:library\/)?(node|python|ubuntu|debian):(\d+)(?:\.(\d+))?(?:[.\-@]|$)/i.exec(image);
  const name = match?.[1]?.toLowerCase();
  const minimum = name ? MIN_SUPPORTED[name] : undefined;
  if (!name || !minimum || !match?.[2]) return null;
  const major = Number(match[2]);
  const minor = Number(match[3] ?? 0);
  const eol = major < minimum[0] || (major === minimum[0] && minor < minimum[1]);
  return eol ? `${name}:${match[2]}${match[3] !== undefined ? `.${match[3]}` : ""}` : null;
}

/**
 * The non-root user an image runs as without any `USER` line, for images that are built that way. Today only the
 * `nginx-unprivileged` images (`nginxinc/nginx-unprivileged`, UID 101), which exist to run nginx without root.
 */
export function defaultNonRootUser(image: string): string | undefined {
  return /(?:^|\/)nginx-unprivileged(?::|@|$)/i.test(image) ? "nginx" : undefined;
}

/** Generic advice for IM-03, for images with no better answer. */
export const GENERIC_ROOT_ADVICE = "Add a USER instruction with a non-root user before the final CMD or ENTRYPOINT.";

/**
 * Advice for IM-03 that fits the base image. The generic text (create a user with `adduser`, `USER node`) is wrong for
 * web-server images: they start as root only to bind port 80, so the fix is a high port, a user the image already has,
 * and writable runtime directories. The image facts below come from the official images' documentation and were not
 * re-checked against every tag.
 *
 * @param image - Base image of the final stage, as written in the Dockerfile
 */
export function rootAdvice(image: string | undefined): string {
  const name = (image ?? "").toLowerCase().replace(/^(?:docker\.io\/)?(?:library\/)?/, "").split(/[:@]/)[0] ?? "";
  if (name === "nginx") {
    return "The official nginx image starts as root so it can bind port 80. Switch the base image to nginxinc/nginx-unprivileged (it runs as the nginx user and listens on 8080), or keep nginx and add `USER nginx` after moving `listen` to a port above 1024 and pointing `pid` and the temp and cache paths at directories that user can write.";
  }
  if (name === "httpd") {
    return "The official httpd image starts as root so it can bind port 80. Set `Listen` to a port above 1024 in httpd.conf, make the log and PID directories writable for the `daemon` user the image's httpd.conf runs Apache as, then add `USER daemon` (check the user in your tag's httpd.conf). Not `USER node`: this is not a Node image.";
  }
  return GENERIC_ROOT_ADVICE;
}

export function runsAsRoot(user: string | undefined): boolean {
  if (user === undefined) return true;
  const name = (user.split(":")[0] ?? "").toLowerCase();
  return name === "root" || name === "0";
}

export interface DockerfileStage {
  alias?: string;
  /** Base image of the stage (a stage built FROM an earlier stage carries that stage's image). */
  image: string;
  line: number;
  user: string | undefined;
  scratch: boolean;
}

export interface DockerfileState {
  aliases: Set<string>;
  args: Map<string, string>;
  /** Effective USER per named stage, so a final stage built FROM an earlier stage inherits it. */
  stageUsers: Map<string, string | undefined>;
  /** Base image per named stage, so advice for a final stage built FROM an earlier one can name the real image. */
  stageImages: Map<string, string>;
  stage: DockerfileStage | null;
}

/** An image with an explicit `:latest` tag, or with neither a tag nor a digest. */
export function isMutableTag(image: string): boolean {
  return image.endsWith(":latest") || (!image.includes(":") && !image.includes("@"));
}
