import {
  lstatSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { dirname } from "node:path";
import type { DotfEnv } from "./env.js";
import { runGit, type GitRunner } from "./git.js";
import { ensureExcludeFile } from "./main-repo-config.js";

export interface InitDeps {
  run?: GitRunner;
}

export interface InitResult {
  state: "initialized" | "already-initialized";
  repoPath: string;
  branch: string | null;
}

export class InitError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "InitError";
  }
}

type RepoPathState = "none" | "empty-dir" | "already" | "conflict";

export function initMainRepo(env: DotfEnv, deps: InitDeps = {}): InitResult {
  const run = deps.run ?? runGit;
  const state = inspectRepoPath(env.repoPath, run);

  if (state === "conflict") {
    throw new InitError(
      `path exists and is not an empty directory or bare repository: ${env.repoPath}`,
      "Refusing to modify existing files. Move it away or set DOTFILES_REPO to another path.",
    );
  }

  if (state === "already") {
    configureRepo(env, run);
    return {
      state: "already-initialized",
      repoPath: env.repoPath,
      branch: readBranch(env.repoPath, run),
    };
  }

  mkdirSync(dirname(env.repoPath), { recursive: true });
  const initResult = run(["init", "--bare", env.repoPath], 30_000);
  checkGit(initResult, `Failed to initialize bare repository at ${env.repoPath}`);

  const headResult = run([
    "--git-dir",
    env.repoPath,
    "symbolic-ref",
    "HEAD",
    "refs/heads/main",
  ]);
  checkGit(headResult, "Failed to set HEAD to refs/heads/main");

  configureRepo(env, run);

  return {
    state: "initialized",
    repoPath: env.repoPath,
    branch: "main",
  };
}

function configureRepo(env: DotfEnv, run: GitRunner): void {
  const configResult = run([
    "--git-dir",
    env.repoPath,
    "config",
    "--local",
    "status.showUntrackedFiles",
    "no",
  ]);
  checkGit(configResult, "Failed to configure status.showUntrackedFiles");
  ensureExcludeFile(env, env.repoPath);
}

function inspectRepoPath(repoPath: string, run: GitRunner): RepoPathState {
  let stats;
  try {
    stats = lstatSync(repoPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return "none";
    }
    throw new InitError(
      `cannot inspect repository path ${repoPath}: ${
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
    throw new InitError(
      `cannot read repository path ${repoPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (contents.length === 0) {
    return "empty-dir";
  }

  const bareResult = run([
    "--git-dir",
    repoPath,
    "rev-parse",
    "--is-bare-repository",
  ]);
  if (bareResult.status === 0 && bareResult.stdout.trim() === "true") {
    return "already";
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

function checkGit(result: ReturnType<GitRunner>, message: string): void {
  if (result.error) {
    if (result.error.code === "ENOENT") {
      throw new InitError("git executable not found");
    }
    throw new InitError(`Failed to run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new InitError(message, result.stderr.trim() || undefined);
  }
}
