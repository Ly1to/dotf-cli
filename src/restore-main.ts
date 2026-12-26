import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { backupBaseFor } from "./backup.js";
import { relativeInside, type DotfEnv } from "./env.js";
import { runGit, type GitRunner } from "./git.js";
import { isAffirmative, type Prompter } from "./prompt.js";
import { githubRepoIdentity, parseGithubSshUrl } from "./repo-url.js";

export interface RestoreDeps {
  prompt: Prompter;
  run?: GitRunner;
  now?: () => Date;
}

export interface RestoreResult {
  state: "imported" | "already-imported" | "cancelled";
  url: string;
  repoPath: string;
  branch: string | null;
  files: number;
  backupPath: string | null;
}

export class RestoreError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "RestoreError";
  }
}

export async function restoreMainRepo(
  env: DotfEnv,
  url: string,
  deps: RestoreDeps,
): Promise<RestoreResult> {
  const parsed = parseGithubSshUrl(url);
  const identity = githubRepoIdentity(url);
  if (!parsed || !identity) {
    throw new RestoreError(`invalid GitHub SSH repository URL: ${url}`);
  }

  const run = deps.run ?? runGit;
  const now = deps.now ?? (() => new Date());

  const existing = inspectRepoPath(env.repoPath, identity, run);
  if (existing === "same-repo") {
    return {
      state: "already-imported",
      url,
      repoPath: env.repoPath,
      branch: readBranch(env.repoPath, run),
      files: countHeadFiles(env.repoPath, run),
      backupPath: null,
    };
  }
  if (existing === "conflict") {
    throw new RestoreError(
      `main repository path already exists and is not this repository: ${env.repoPath}`,
      "Refusing to overwrite it. Move it away or set DOTFILES_REPO to another path.",
    );
  }

  const parent = dirname(env.repoPath);
  mkdirSync(parent, { recursive: true });
  const stagingParent = mkdtempSync(join(parent, ".dotf-restore-"));
  const stagingRepo = join(stagingParent, "repo.git");

  const movedBackups: Array<{ from: string; to: string }> = [];
  let backupBase: string | null = null;
  let checkedOut = false;
  let trackedFiles: string[] = [];

  try {
    const cloneResult = run(["clone", "--bare", "--", url, stagingRepo], 120_000);
    checkGitResult(cloneResult, `Failed to clone ${url}`);

    const configResult = run([
      "--git-dir",
      stagingRepo,
      "config",
      "--local",
      "status.showUntrackedFiles",
      "no",
    ]);
    checkGitResult(configResult, "Failed to configure status.showUntrackedFiles");

    ensureExcludeFile(env, stagingRepo);

    const hasHead =
      run(["--git-dir", stagingRepo, "rev-parse", "--verify", "HEAD"]).status === 0;
    const branch = readBranch(stagingRepo, run);

    if (hasHead) {
      const treeResult = run([
        "--git-dir",
        stagingRepo,
        "ls-tree",
        "-r",
        "-z",
        "--name-only",
        "HEAD",
      ]);
      checkGitResult(treeResult, "Failed to list tracked files in main repository");
      trackedFiles = treeResult.stdout
        .split("\0")
        .filter(Boolean);
    }

    const conflicts = trackedFiles.filter((file) =>
      pathExists(join(env.home, file)),
    );

    if (conflicts.length > 0) {
      backupBase = backupBaseFor(env, now());
      const answer = await deps.prompt.question(
        formatConflictPrompt(env, conflicts, backupBase),
      );
      if (!isAffirmative(answer)) {
        cleanupStaging(stagingParent);
        return {
          state: "cancelled",
          url,
          repoPath: env.repoPath,
          branch,
          files: trackedFiles.length,
          backupPath: null,
        };
      }

      for (const file of conflicts) {
        const from = join(env.home, file);
        const to = join(backupBase, file);
        try {
          mkdirSync(dirname(to), { recursive: true });
          renameSync(from, to);
          movedBackups.push({ from, to });
        } catch (error) {
          rollbackBackups(movedBackups);
          throw new RestoreError(
            `Failed to back up ${from}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }

    if (hasHead) {
      const checkoutResult = run([
        "-C",
        env.home,
        "--git-dir",
        stagingRepo,
        "--work-tree",
        env.home,
        "checkout",
        "HEAD",
        "--",
        ".",
      ]);
      if (checkoutResult.status !== 0) {
        rollbackCheckout(env.home, trackedFiles);
        rollbackBackups(movedBackups);
        throw new RestoreError(
          "Failed to checkout main repository into $HOME",
          checkoutResult.stderr.trim() || undefined,
        );
      }
      checkedOut = true;
    }

    try {
      if (existing === "empty-dir") {
        rmdirSync(env.repoPath);
      }
      renameSync(stagingRepo, env.repoPath);
    } catch (error) {
      if (checkedOut) {
        rollbackCheckout(env.home, trackedFiles);
      }
      rollbackBackups(movedBackups);
      throw new RestoreError(
        `Failed to place main repository at ${env.repoPath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    cleanupStaging(stagingParent);

    return {
      state: "imported",
      url,
      repoPath: env.repoPath,
      branch,
      files: trackedFiles.length,
      backupPath: backupBase,
    };
  } finally {
    rmSync(stagingParent, { recursive: true, force: true });
  }
}

type RepoPathState = "none" | "empty-dir" | "same-repo" | "conflict";

function inspectRepoPath(
  repoPath: string,
  identity: string,
  run: GitRunner,
): RepoPathState {
  let stats;
  try {
    stats = lstatSync(repoPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return "none";
    }
    throw new RestoreError(
      `cannot inspect main repository path ${repoPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!stats.isDirectory()) {
    return "conflict";
  }

  let contents: string[] = [];
  try {
    contents = readdirSync(repoPath);
  } catch (error) {
    throw new RestoreError(
      `cannot read main repository path ${repoPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (contents.length === 0) {
    return "empty-dir";
  }

  const remote = run(["--git-dir", repoPath, "remote", "get-url", "origin"]);
  if (
    remote.status === 0 &&
    githubRepoIdentity(remote.stdout.trim()) === identity
  ) {
    return "same-repo";
  }

  return "conflict";
}

function readBranch(repoPath: string, run: GitRunner): string | null {
  const result = run(["--git-dir", repoPath, "symbolic-ref", "--short", "HEAD"]);
  if (result.status !== 0) {
    return null;
  }
  const branch = result.stdout.trim();
  return branch || null;
}

function countHeadFiles(repoPath: string, run: GitRunner): number {
  if (run(["--git-dir", repoPath, "rev-parse", "--verify", "HEAD"]).status !== 0) {
    return 0;
  }
  const result = run([
    "--git-dir",
    repoPath,
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    "HEAD",
  ]);
  if (result.status !== 0) {
    return 0;
  }
  return result.stdout.split("\0").filter(Boolean).length;
}

function ensureExcludeFile(env: DotfEnv, repoPath: string): void {
  const excludePath = join(repoPath, "info", "exclude");
  const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  const wanted: string[] = [];

  const repoRel = relativeInside(env.home, env.repoPath);
  if (repoRel !== null) {
    wanted.push(`/${repoRel.split(sep).join("/")}/`);
  }
  const backupRel = relativeInside(env.home, env.backupRoot);
  if (backupRel !== null) {
    wanted.push(`/${backupRel.split(sep).join("/")}/`);
  }

  const existingLines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = wanted.filter((line) => !existingLines.has(line));
  if (missing.length === 0) {
    return;
  }

  mkdirSync(dirname(excludePath), { recursive: true });
  const separator = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync(
    excludePath,
    `${existing}${separator}${missing.join("\n")}\n`,
    "utf8",
  );
}

function checkGitResult(result: ReturnType<GitRunner>, message: string): void {
  if (result.error) {
    if (result.error.code === "ETIMEDOUT") {
      throw new RestoreError("Timed out while contacting the repository");
    }
    if (result.error.code === "ENOENT") {
      throw new RestoreError("git executable not found");
    }
    throw new RestoreError(`Failed to run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new RestoreError(message, result.stderr.trim() || undefined);
  }
}

function formatConflictPrompt(
  env: DotfEnv,
  conflicts: string[],
  backupBase: string,
): string {
  const shown = conflicts.slice(0, 10).map((file) => `  ${file}`);
  const more =
    conflicts.length > 10 ? `\n  ... and ${conflicts.length - 10} more` : "";
  return (
    `Conflicting files in ${env.home}: ${conflicts.length}\n` +
    `${shown.join("\n")}${more}\n` +
    `Back them up to ${backupBase} and continue? [y/N] `
  );
}

function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

function rollbackBackups(moved: Array<{ from: string; to: string }>): void {
  for (const entry of [...moved].reverse()) {
    if (!pathExists(entry.from) && pathExists(entry.to)) {
      try {
        mkdirSync(dirname(entry.from), { recursive: true });
        renameSync(entry.to, entry.from);
      } catch {
        // Best effort rollback.
      }
    }
  }
}

function rollbackCheckout(home: string, trackedFiles: string[]): void {
  for (const file of trackedFiles) {
    const target = join(home, file);
    if (!pathExists(target)) {
      continue;
    }
    try {
      const stats = lstatSync(target);
      if (stats.isDirectory()) {
        rmSync(target, { recursive: true, force: true });
      } else {
        rmSync(target, { force: true });
      }
    } catch {
      // Best effort rollback.
    }
  }
}

function cleanupStaging(path: string): void {
  rmSync(path, { recursive: true, force: true });
}
