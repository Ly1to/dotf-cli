import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfig, type RepoEntry } from "./config.js";
import {
  isReservedTarget,
  resolveTargetPath,
  type DotfEnv,
} from "./env.js";
import { runGit, type GitResult, type GitRunner } from "./git.js";
import { ensureExcludeFile } from "./main-repo-config.js";
import { githubRepoIdentity } from "./repo-url.js";

export type SyncItemStatus =
  | "cloned"
  | "updated"
  | "restored"
  | "up-to-date"
  | "skipped"
  | "failed";

export interface SyncItemResult {
  name: string;
  kind: "main" | "independent";
  path: string;
  url: string | null;
  status: SyncItemStatus;
  detail?: string;
  restoredFiles?: number;
}

export interface SyncResult {
  main: SyncItemResult;
  repos: SyncItemResult[];
  items: SyncItemResult[];
  failed: number;
}

export interface SyncDeps {
  run?: GitRunner;
}

export class SyncError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "SyncError";
  }
}

/**
 * Sync the main dotfiles repository and every independent repository recorded
 * in config.tsv.
 *
 * Policy:
 * - Clean and merely behind upstream: fast-forward only.
 * - Local changes, diverged branches, detached HEAD or missing upstream: report
 *   failure and never overwrite.
 * - Main repository: restore missing tracked files from HEAD without touching
 *   existing local modifications.
 * - Independent repository missing locally: clone it.
 */
export function syncRepos(
  env: DotfEnv,
  deps: SyncDeps = {},
): SyncResult {
  const run = deps.run ?? runGit;
  const entries = readConfig(env.home);

  const main = syncMainRepo(env, run);
  const repos = entries.map((entry) => syncIndependentRepo(env, entry, run));
  const items = [main, ...repos];

  return {
    main,
    repos,
    items,
    failed: items.filter((item) => item.status === "failed").length,
  };
}

function syncMainRepo(env: DotfEnv, run: GitRunner): SyncItemResult {
  const base: SyncItemResult = {
    name: "main",
    kind: "main",
    path: env.repoPath,
    url: null,
    status: "failed",
  };

  const existsCheck = run(["--git-dir", env.repoPath, "rev-parse", "--git-dir"]);
  if (existsCheck.error?.code === "ENOENT") {
    throw new SyncError("git executable not found");
  }
  if (existsCheck.status !== 0) {
    throw new SyncError(
      `main dotfiles repository not found at ${env.repoPath}`,
      "Run `dotf init` or `dotf restore <github-ssh-url>` first.",
    );
  }

  try {
    ensureExcludeFile(env, env.repoPath);
  } catch (error) {
    return {
      ...base,
      detail: `failed to update info/exclude: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  const hasHead =
    run(["--git-dir", env.repoPath, "rev-parse", "--verify", "HEAD"]).status === 0;
  if (!hasHead) {
    return { ...base, status: "up-to-date", detail: "no commits" };
  }

  let restoredFiles = 0;
  const treeResult = run([
    "--git-dir",
    env.repoPath,
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    "HEAD",
  ]);
  if (treeResult.status !== 0) {
    return {
      ...base,
      detail: `failed to list tracked files: ${
        gitFailure(treeResult) ?? "unknown error"
      }`,
    };
  }

  const trackedFiles = treeResult.stdout.split("\0").filter(Boolean);
  const missing = trackedFiles.filter(
    (file) => !pathExists(join(env.home, file)),
  );
  if (missing.length > 0) {
    const checkoutResult = run([
      "--git-dir",
      env.repoPath,
      "--work-tree",
      env.home,
      "checkout",
      "HEAD",
      "--",
      ...missing,
    ]);
    const checkoutFailure = gitFailure(checkoutResult);
    if (checkoutFailure) {
      return {
        ...base,
        detail: `failed to restore missing files: ${checkoutFailure}`,
      };
    }
    restoredFiles = missing.length;
  }

  const restoredDetail =
    restoredFiles > 0 ? `restored ${restoredFiles} missing file(s)` : undefined;

  const dirtyResult = run([
    "--git-dir",
    env.repoPath,
    "--work-tree",
    env.home,
    "status",
    "--porcelain",
    "--untracked-files=no",
  ]);
  const dirtyFailure = gitFailure(dirtyResult);
  if (dirtyFailure) {
    return { ...base, detail: `failed to inspect work-tree: ${dirtyFailure}` };
  }
  if (dirtyResult.stdout.trim() !== "") {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: "local changes in work-tree",
    };
  }

  const branchResult = run([
    "--git-dir",
    env.repoPath,
    "symbolic-ref",
    "--short",
    "HEAD",
  ]);
  if (branchResult.status !== 0) {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: "detached HEAD",
    };
  }
  const branch = branchResult.stdout.trim();
  if (!branch) {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: "detached HEAD",
    };
  }

  const originResult = run([
    "--git-dir",
    env.repoPath,
    "remote",
    "get-url",
    "origin",
  ]);
  const originUrl =
    originResult.status === 0 ? originResult.stdout.trim() : "";
  if (!originUrl) {
    return {
      ...base,
      status: restoredFiles > 0 ? "restored" : "skipped",
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: restoredDetail
        ? `${restoredDetail}; no origin remote`
        : "no origin remote",
    };
  }
  base.url = originUrl;

  const fetchResult = run(
    ["--git-dir", env.repoPath, "fetch", "origin", branch],
    120_000,
  );
  const fetchFailure = gitFailure(fetchResult);
  if (fetchFailure) {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: `fetch failed: ${fetchFailure}`,
    };
  }

  const counts = readAheadBehind(run, [
    "--git-dir",
    env.repoPath,
    "rev-list",
    "--left-right",
    "--count",
    "HEAD...FETCH_HEAD",
  ]);
  if (typeof counts === "string") {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: `failed to compare with origin/${branch}: ${counts}`,
    };
  }

  const { ahead, behind } = counts;
  if (ahead > 0 && behind > 0) {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: `diverged from origin/${branch}`,
    };
  }
  if (behind === 0) {
    return {
      ...base,
      status: restoredFiles > 0 ? "restored" : "up-to-date",
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      ...(restoredDetail ? { detail: restoredDetail } : {}),
    };
  }

  const mergeResult = run([
    "--git-dir",
    env.repoPath,
    "--work-tree",
    env.home,
    "merge",
    "--ff-only",
    "FETCH_HEAD",
  ]);
  const mergeFailure = gitFailure(mergeResult);
  if (mergeFailure) {
    return {
      ...base,
      ...(restoredFiles > 0 ? { restoredFiles } : {}),
      detail: `fast-forward failed: ${mergeFailure}`,
    };
  }

  return {
    ...base,
    status: "updated",
    ...(restoredFiles > 0 ? { restoredFiles } : {}),
    detail: restoredDetail ?? `fast-forwarded to origin/${branch}`,
  };
}

function syncIndependentRepo(
  env: DotfEnv,
  entry: RepoEntry,
  run: GitRunner,
): SyncItemResult {
  const base: SyncItemResult = {
    name: entry.name,
    kind: "independent",
    path: entry.path,
    url: entry.url,
    status: "failed",
  };

  let target: { absolute: string; relative: string };
  try {
    target = resolveTargetPath(env, entry.path);
  } catch (error) {
    return {
      ...base,
      detail: `invalid path: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
  base.path = target.absolute;

  if (isReservedTarget(env, target.absolute)) {
    return { ...base, detail: "reserved path" };
  }

  if (!pathExists(target.absolute)) {
    try {
      mkdirSync(dirname(target.absolute), { recursive: true });
    } catch (error) {
      return {
        ...base,
        detail: `failed to create parent directory: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
    const cloneResult = run(
      ["clone", "--", entry.url, target.absolute],
      120_000,
    );
    const cloneFailure = gitFailure(cloneResult);
    if (cloneFailure) {
      return { ...base, detail: `clone failed: ${cloneFailure}` };
    }
    return { ...base, status: "cloned" };
  }

  if (!isGitWorkingRepo(target.absolute)) {
    return { ...base, detail: "target exists and is not a git repository" };
  }

  const originResult = run([
    "-C",
    target.absolute,
    "remote",
    "get-url",
    "origin",
  ]);
  const originUrl =
    originResult.status === 0 ? originResult.stdout.trim() : "";
  if (!originUrl) {
    return { ...base, detail: "no origin remote" };
  }
  if (!sameRepoUrl(originUrl, entry.url)) {
    return {
      ...base,
      detail: `origin remote does not match config.tsv URL: ${originUrl}`,
    };
  }

  const dirtyResult = run([
    "-C",
    target.absolute,
    "status",
    "--porcelain",
    "--untracked-files=no",
  ]);
  const dirtyFailure = gitFailure(dirtyResult);
  if (dirtyFailure) {
    return { ...base, detail: `failed to inspect work-tree: ${dirtyFailure}` };
  }
  if (dirtyResult.stdout.trim() !== "") {
    return { ...base, detail: "local changes" };
  }

  const branchResult = run([
    "-C",
    target.absolute,
    "symbolic-ref",
    "--short",
    "HEAD",
  ]);
  if (branchResult.status !== 0 || !branchResult.stdout.trim()) {
    return { ...base, detail: "detached HEAD" };
  }

  const upstreamResult = run([
    "-C",
    target.absolute,
    "rev-parse",
    "--abbrev-ref",
    "--symbolic-full-name",
    "@{u}",
  ]);
  const upstream = upstreamResult.stdout.trim();
  if (upstreamResult.status !== 0 || !upstream) {
    return { ...base, detail: "no upstream" };
  }

  const fetchResult = run(
    ["-C", target.absolute, "fetch", "--prune"],
    120_000,
  );
  const fetchFailure = gitFailure(fetchResult);
  if (fetchFailure) {
    return { ...base, detail: `fetch failed: ${fetchFailure}` };
  }

  const counts = readAheadBehind(run, [
    "-C",
    target.absolute,
    "rev-list",
    "--left-right",
    "--count",
    "HEAD...@{u}",
  ]);
  if (typeof counts === "string") {
    return {
      ...base,
      detail: `failed to compare with ${upstream}: ${counts}`,
    };
  }

  const { ahead, behind } = counts;
  if (ahead > 0 && behind > 0) {
    return { ...base, detail: `diverged from ${upstream}` };
  }
  if (behind === 0) {
    return { ...base, status: "up-to-date" };
  }

  const mergeResult = run([
    "-C",
    target.absolute,
    "merge",
    "--ff-only",
    "@{u}",
  ]);
  const mergeFailure = gitFailure(mergeResult);
  if (mergeFailure) {
    return { ...base, detail: `fast-forward failed: ${mergeFailure}` };
  }

  return {
    ...base,
    status: "updated",
    detail: `fast-forwarded to ${upstream}`,
  };
}

function readAheadBehind(
  run: GitRunner,
  args: string[],
): { ahead: number; behind: number } | string {
  const result = run(args);
  const failure = gitFailure(result);
  if (failure) {
    return failure;
  }
  const parts = result.stdout.trim().split(/\s+/);
  if (parts.length !== 2) {
    return `unexpected rev-list output: ${result.stdout.trim()}`;
  }
  const ahead = Number.parseInt(parts[0]!, 10);
  const behind = Number.parseInt(parts[1]!, 10);
  if (Number.isNaN(ahead) || Number.isNaN(behind)) {
    return `unexpected rev-list output: ${result.stdout.trim()}`;
  }
  return { ahead, behind };
}

function gitFailure(result: GitResult): string | null {
  if (result.error) {
    if (result.error.code === "ENOENT") {
      return "git executable not found";
    }
    if (result.error.code === "ETIMEDOUT") {
      return "timed out";
    }
    return `failed to run git: ${result.error.message}`;
  }
  if (result.status !== 0) {
    return result.stderr.trim() || `git exited with code ${result.status}`;
  }
  return null;
}

function isGitWorkingRepo(path: string): boolean {
  try {
    if (!lstatSync(path).isDirectory()) {
      return false;
    }
    return existsSync(join(path, ".git"));
  } catch {
    return false;
  }
}

function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

function sameRepoUrl(a: string, b: string): boolean {
  const identityA = githubRepoIdentity(a);
  const identityB = githubRepoIdentity(b);
  if (identityA && identityB) {
    return identityA === identityB;
  }
  return a.trim() === b.trim();
}
