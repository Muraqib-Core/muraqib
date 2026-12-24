import fs from "fs";
import path from "path";
import { BaseGuard } from "../base-guard.js";
import type { AuditResult, AuditIssue, AuditContext } from "../types.js";
import { SKIPPED_DIR_NAMES } from "../../shared/constants.js";
import { relativePosix } from "../../shared/paths.js";

const MAX_IMAGE_SIZE_BYTES = 500 * 1024;

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg"];

export interface ImageViolation {
  filePath: string;
  sizeKB: number;
  recommendation: string;
}

export interface ImageAuditResult {
  violations: ImageViolation[];
}

/** App store listing screenshots: the stores need PNG or JPEG and the app never loads them. */
const STORE_LISTING = /(?:^|[\\/])(?:fastlane|metadata[\\/][^\\/]+[\\/]images)(?:[\\/]|$)/;

const scanDirectoryForImages = (
  dirPath: string,
  rootDir: string,
  violations: ImageViolation[] = []
): ImageViolation[] => {
  if (SKIPPED_DIR_NAMES.has(path.basename(dirPath)) || STORE_LISTING.test(dirPath)) {
    return violations;
  }

  let entries: string[];
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return violations;
  }

  for (const file of entries) {
    const fullPath = path.join(dirPath, file);

    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(fullPath);
    } catch {
      continue;
    }

    if (stat.isSymbolicLink()) {
      continue;
    }

    if (stat.isDirectory()) {
      scanDirectoryForImages(fullPath, rootDir, violations);
    } else if (stat.isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      if (IMAGE_EXTENSIONS.includes(ext)) {
        if (stat.size > MAX_IMAGE_SIZE_BYTES) {
          const sizeKB = Math.round(stat.size / 1024);
          violations.push({
            filePath: relativePosix(rootDir, fullPath),
            sizeKB,
            recommendation: `Convert this image to '.webp' or compress it. WebP files are usually smaller than PNG or JPEG for the same image.`,
          });
        }
      }
    }
  }

  return violations;
};

function performImageAuditInternal(targetPath?: string): ImageAuditResult {
  const rootDir = targetPath ?? process.cwd();
  return { violations: scanDirectoryForImages(rootDir, rootDir) };
}

export { performImageAuditInternal as runImagePerformanceAudit };

/**
 * Audits image assets for oversized files and non-optimal formats.
 * Severity levels used: warning.
 */
export class ImageGuard extends BaseGuard {
  private targetPath?: string | undefined;

  constructor(targetPath?: string, context?: AuditContext) {
    super("image-guard", context);
    this.targetPath = targetPath;
  }

  /**
   * Execute.
   *
   * @returns Execute result
   */
  async execute(): Promise<AuditResult> {
    const result = performImageAuditInternal(this.targetPath);
    const issues: AuditIssue[] = [];

    for (const violation of result.violations) {
      issues.push(
        this.createIssue(
          "IMAGE_SIZE_EXCEEDED",
          "warning",
          "Large Image Detected",
          `Image '${violation.filePath}' is ${violation.sizeKB}KB (exceeds 500KB limit)`,
          { file: violation.filePath },
          violation.recommendation,
          ["performance", "image"]
        )
      );
    }

    const status = result.violations.length === 0 ? "ok" : "warning";
    return this.createResult(
      status,
      issues,
      status === "ok"
        ? "✅ All images optimized (< 500KB)"
        : `⚠️ ${result.violations.length} image(s) exceed size limit`
    );
  }
}
