import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import process from "node:process";
import {
  getTrackedFiles,
  postcheckAdd,
  precheckAdd,
} from "./add-guard.js";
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

  let trackedBefore: Set<string> | null = null;
  if (command === "add") {
    const rejection = precheckAdd(env, args.slice(1));
    if (rejection) {
      process.stderr.write(`dotf: ${rejection}\n`);
      return 1;
    }
    trackedBefore = getTrackedFiles(env);
  }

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

  if (command === "add" && trackedBefore) {
    const { violations } = postcheckAdd(env, trackedBefore);
    if (violations.length > 0) {
      if (violations.includes(".gitconfig")) {
        process.stderr.write(
          "dotf: refusing to track .gitconfig; use `dotf user <name> <email>` to configure git identity instead\n",
        );
      } else {
        process.stderr.write(
          `dotf: refusing to track excluded path(s): ${violations.join(", ")}\n`,
        );
      }
      return 1;
    }
  }

  return result.status;
}
