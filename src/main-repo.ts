import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import process from "node:process";
import type { DotfEnv } from "./env.js";

/**
 * Git commands that are safe and useful for daily main-repository management.
 * Keep this list intentionally small; custom CLI commands cover the rest.
 */
export const ALLOWED_GIT_COMMANDS = [
  "add",
  "checkout",
  "commit",
  "diff",
  "fetch",
  "log",
  "mv",
  "pull",
  "push",
  "reset",
  "rm",
  "show",
  "status",
] as const;

const ALLOWED_GIT_COMMAND_SET = new Set<string>(ALLOWED_GIT_COMMANDS);

export function isAllowedGitCommand(command: string): boolean {
  return ALLOWED_GIT_COMMAND_SET.has(command);
}

/**
 * Run a whitelisted git command against the main dotfiles repository using
 * --git-dir=$DOTFILES_REPO --work-tree=$DOTFILES_HOME.
 */
export function runMainGit(env: DotfEnv, args: string[]): number {
  const command = args[0];
  if (!command || !isAllowedGitCommand(command)) {
    process.stderr.write(
      `dotf: unsupported git command: ${command ?? "(none)"}\n`,
    );
    process.stderr.write(
      `Allowed git commands: ${ALLOWED_GIT_COMMANDS.join(", ")}\n`,
    );
    return 2;
  }

  if (!existsSync(env.repoPath)) {
    process.stderr.write(`dotf: dotfiles repository not found at ${env.repoPath}\n`);
    process.stderr.write(
      "Run `dotf restore <github-ssh-url>` to import the main repository first.\n",
    );
    return 1;
  }

  if (command === "add" && targetsGitconfigExplicitly(env, args.slice(1))) {
    writeGitconfigRejection();
    return 1;
  }

  const gitconfigTrackedBefore =
    command === "add" && isGitconfigTracked(env);

  const result = spawnSync(
    "git",
    [
      "--git-dir",
      env.repoPath,
      "--work-tree",
      env.home,
      ...args,
    ],
    {
      stdio: "inherit",
    },
  );

  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === "ENOENT") {
      process.stderr.write("dotf: git executable not found\n");
    } else {
      process.stderr.write(`dotf: failed to run git: ${result.error.message}\n`);
    }
    return 1;
  }

  if (result.status === null) {
    return 1;
  }
  if (result.status !== 0) {
    return result.status;
  }

  if (
    command === "add" &&
    !gitconfigTrackedBefore &&
    isGitconfigTracked(env)
  ) {
    spawnSync(
      "git",
      [
        "--git-dir",
        env.repoPath,
        "--work-tree",
        env.home,
        "rm",
        "--cached",
        "-f",
        "--",
        ".gitconfig",
      ],
      { stdio: "ignore" },
    );
    writeGitconfigRejection();
    return 1;
  }

  return result.status;
}

function targetsGitconfigExplicitly(env: DotfEnv, args: string[]): boolean {
  const gitconfig = join(env.home, ".gitconfig");
  let afterSeparator = false;

  for (const arg of args) {
    if (!afterSeparator && arg === "--") {
      afterSeparator = true;
      continue;
    }
    if (!afterSeparator && arg.startsWith("-")) {
      continue;
    }
    if (resolveArgument(env, arg) === gitconfig) {
      return true;
    }
  }
  return false;
}

function resolveArgument(env: DotfEnv, arg: string): string {
  if (arg === "~") {
    return env.home;
  }
  if (arg.startsWith("~/")) {
    return resolve(env.home, arg.slice(2));
  }
  if (isAbsolute(arg)) {
    return resolve(arg);
  }
  return resolve(process.cwd(), arg);
}

function isGitconfigTracked(env: DotfEnv): boolean {
  const result = spawnSync(
    "git",
    [
      "--git-dir",
      env.repoPath,
      "ls-files",
      "--error-unmatch",
      "--",
      ".gitconfig",
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "ignore"],
    },
  );
  return result.status === 0;
}

function writeGitconfigRejection(): void {
  process.stderr.write(
    "dotf: refusing to track .gitconfig; use `dotf user <name> <email>` to configure git identity instead\n",
  );
}
