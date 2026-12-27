import { spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { readConfig } from "./config.js";
import {
  isReservedTarget,
  resolveTargetPath,
  type DotfEnv,
} from "./env.js";
import { ALLOWED_GIT_COMMANDS, isAllowedGitCommand } from "./main-repo.js";

/**
 * Run a whitelisted git command inside an independent repository registered in
 * config.tsv. The git process runs with the repository path as its working
 * directory so relative paths resolve naturally.
 */
export function runRepoGit(
  env: DotfEnv,
  name: string,
  args: string[],
): number {
  const command = args[0];
  if (!command) {
    process.stderr.write("dotf: repo requires a git command\n");
    process.stderr.write(
      `Allowed git commands: ${ALLOWED_GIT_COMMANDS.join(", ")}\n`,
    );
    return 2;
  }
  if (!isAllowedGitCommand(command)) {
    process.stderr.write(`dotf: unsupported git command: ${command}\n`);
    process.stderr.write(
      `Allowed git commands: ${ALLOWED_GIT_COMMANDS.join(", ")}\n`,
    );
    return 2;
  }

  let entryName = name;
  let entryPath: string;
  try {
    const entries = readConfig(env.home);
    const entry = entries.find((item) => item.name === name);
    if (!entry) {
      process.stderr.write(
        `dotf: independent repository not found in config.tsv: ${name}\n`,
      );
      return 1;
    }
    entryName = entry.name;
    entryPath = entry.path;
  } catch (error) {
    process.stderr.write(
      `dotf: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 1;
  }

  let target: { absolute: string; relative: string };
  try {
    target = resolveTargetPath(env, entryPath);
  } catch (error) {
    process.stderr.write(
      `dotf: invalid repository path for ${entryName}: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
    return 1;
  }
  if (isReservedTarget(env, target.absolute)) {
    process.stderr.write(
      `dotf: repository path is reserved: ${target.relative}\n`,
    );
    return 1;
  }

  if (!isGitWorkingRepo(target.absolute)) {
    process.stderr.write(
      `dotf: repository is not available locally: ${entryName} (${target.relative})\n`,
    );
    process.stderr.write("Run `dotf sync` or `dotf import` first.\n");
    return 1;
  }

  const result = spawnSync("git", args, {
    cwd: target.absolute,
    stdio: "inherit",
  });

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
