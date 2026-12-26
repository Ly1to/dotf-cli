import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import process from "node:process";
import type { DotfEnv } from "./env.js";

/**
 * Run a git command against the main dotfiles repository using
 * --git-dir=$DOTFILES_REPO --work-tree=$DOTFILES_HOME.
 */
export function runMainGit(env: DotfEnv, args: string[]): number {
  if (!existsSync(env.repoPath)) {
    process.stderr.write(`dotf: dotfiles repository not found at ${env.repoPath}\n`);
    process.stderr.write(
      "Run `dotf restore <github-ssh-url>` to import the main repository first.\n",
    );
    return 1;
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
      cwd: env.home,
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
  return result.status;
}
