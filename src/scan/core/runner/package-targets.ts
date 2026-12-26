/**
 * Where the scanners that read a `package.json` run: in the project root, or in every nested app when only those have
 * one (`backend/`, `frontend/`).
 */
import path from "node:path";
import { workspaceMembers } from "../../../shared/workspaces.js";
import { findApps, ROOT_APP } from "../../../utils/find-apps.js";
import type { ScanContext } from "../contracts/scanner-engine.js";
import type { ScanIssue } from "../findings/finding.js";

/** One folder a scanner runs in. */
export interface PackageTarget {
  context: ScanContext;
  /** Folder relative to the project root; undefined for the root itself. */
  app?: string;
}

/**
 * The folders a package scanner runs in.
 *
 * @param root - Context of the project root
 * @param skipWorkspaceMembers - Leave out an app that is a workspace of another app, for a scanner that already covers
 * the workspaces of the app it runs in
 * @returns The root alone, or one target for every app when the root has no `package.json`
 */
export function packageTargets(root: ScanContext, skipWorkspaceMembers: boolean): PackageTarget[] {
  const apps = findApps(root.projectPath);
  if (apps.length === 0 || apps.includes(ROOT_APP)) return [{ context: root }];
  const members = new Set(
    skipWorkspaceMembers
      ? apps.flatMap((app) => workspaceMembers(path.join(root.projectPath, app)).map((member) => path.posix.join(app, member)))
      : []
  );
  return apps
    .filter((app) => !members.has(app))
    .map((app) => ({ app, context: { projectPath: path.join(root.projectPath, app), files: [] } }));
}

/** The manifest of a nested app, relative to the project root. */
export function manifestOf(app: string): string {
  return `${app}/package.json`;
}

/**
 * Moves a finding of a nested app to its path from the project root: `package.json` of `backend` becomes
 * `backend/package.json`, and `../pnpm-lock.yaml` of a workspace member becomes `pnpm-lock.yaml`.
 *
 * @param issue - Finding located relative to the app
 * @param app - App folder; undefined for the root, whose findings are returned unchanged
 * @returns The finding located relative to the project root
 */
export function locateInProject(issue: ScanIssue, app: string | undefined): ScanIssue {
  if (app === undefined) return issue;
  const file = path.posix.join(app, issue.location?.file ?? "package.json");
  return { ...issue, location: { ...issue.location, file } };
}
