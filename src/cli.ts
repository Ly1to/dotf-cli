#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ConfigError } from "./config.js";
import {
  DepsError,
  installDeps,
  packagesFileForHome,
  type DepsResult,
} from "./deps.js";
import { resolveDotfEnv } from "./env.js";
import {
  importIndependentRepo,
  ImportError,
  type ImportResult,
} from "./import-repo.js";
import { Prompt } from "./prompt.js";
import {
  initMainRepo,
  InitError,
  type InitResult,
} from "./init.js";
import { runMainGit } from "./main-repo.js";
import { parseGithubSshUrl } from "./repo-url.js";
import { restoreMainRepo, RestoreError, type RestoreResult } from "./restore-main.js";
import { getRemoteStatus, RemoteStatusError } from "./remote-status.js";

const VERSION = "0.9.0";

const HELP = `dotf - dotfiles repository manager

Usage:
  dotf [--help|-h]               Show this help
  dotf --version|-v              Show version
  dotf                           Run git status on the main dotfiles repository
  dotf <git-cmd> [args...]       Run an allowed git command on the main repository
                                 Allowed: add, checkout, commit, diff, fetch, log, mv,
                                 pull, push, reset, rm, show, status
  dotf init                      Initialize the local main bare repository
  dotf status <github-ssh-url>   Show status of a GitHub dotfiles repository
  dotf import <github-ssh-url> [--path <path>]
                                 Import an independent config repository into $HOME
  dotf restore <github-ssh-url> [--no-deps]
                                 Import the main dotfiles repository and install dependencies
  dotf deps <file> [--dry-run]    Install missing packages from a plain-text list via pacman

Examples:
  dotf status
  dotf add -p
  dotf commit -m "update config"
  dotf log --oneline
  dotf init
  dotf status git@github.com:Ly1to/Ly1to-dotfiles.git
  dotf import git@github.com:Ly1to/lazy.nvim-config.git --path .config/nvim
  dotf restore git@github.com:Ly1to/Ly1to-dotfiles.git
  dotf deps ~/.config/dotfiles/packages.txt

Environment:
  DOTFILES_HOME   Working home / work-tree (default: $HOME)
  DOTFILES_REPO   Main bare repository path (default: $DOTFILES_HOME/.dotfiles)
  GIT_TERMINAL_PROMPT is disabled for remote queries to avoid hanging on prompts.
`;

export async function main(argv: string[]): Promise<number> {
  if (argv.length === 0) {
    return runMainGit(resolveDotfEnv(), ["status"]);
  }

  if (argv[0] === "help" || argv[0] === "--help" || argv[0] === "-h") {
    process.stdout.write(HELP);
    return 0;
  }

  if (argv[0] === "--version" || argv[0] === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  if (argv[0] === "init") {
    return handleInit(argv);
  }

  if (argv[0] === "status") {
    return handleStatus(argv);
  }

  if (argv[0] === "import") {
    return handleImport(argv);
  }

  if (argv[0] === "restore") {
    return handleRestore(argv);
  }

  if (argv[0] === "deps") {
    return handleDeps(argv);
  }

  return runMainGit(resolveDotfEnv(), argv);
}

function handleInit(argv: string[]): number {
  if (argv.length !== 1) {
    process.stderr.write("dotf: init does not accept arguments\n\n");
    process.stderr.write("Usage: dotf init\n");
    return 2;
  }

  try {
    const result = initMainRepo(resolveDotfEnv());
    printInitResult(result);
    return 0;
  } catch (error) {
    if (error instanceof InitError) {
      process.stderr.write(`dotf: ${error.message}\n`);
      if (error.detail) {
        process.stderr.write(`${error.detail}\n`);
      }
      return 1;
    }
    if (error instanceof Error) {
      process.stderr.write(`dotf: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

function printInitResult(result: InitResult): void {
  process.stdout.write(`repository  ${result.repoPath}\n`);
  process.stdout.write(`branch      ${result.branch ?? "-"}\n`);
  process.stdout.write(`status      ${result.state}\n`);
}

function handleStatus(argv: string[]): number {
  const args = argv.slice(1);
  const env = resolveDotfEnv();

  if (args.length === 0) {
    return runMainGit(env, ["status"]);
  }

  if (args.length === 1) {
    const arg = args[0]!;

    if (parseGithubSshUrl(arg)) {
      try {
        const status = getRemoteStatus(arg);
        printRemoteStatus(status);
        return 0;
      } catch (error) {
        if (error instanceof RemoteStatusError) {
          process.stdout.write(`repository  ${arg}\n`);
          process.stdout.write("status      unreachable\n");
          process.stdout.write(`error       ${error.message}\n`);
          return 1;
        }
        throw error;
      }
    }

    if (!arg.startsWith("-") && !existsSync(resolve(env.home, arg))) {
      process.stderr.write(
        `dotf: invalid GitHub SSH repository URL: ${arg}\n` +
          "Expected: git@github.com:<owner>/<repo>.git (or an ssh:// URL)\n",
      );
      return 2;
    }
  }

  return runMainGit(env, argv);
}

async function handleImport(argv: string[]): Promise<number> {
  const parsedArgs = parseImportArgs(argv.slice(1));
  if (typeof parsedArgs === "string") {
    process.stderr.write(`dotf: ${parsedArgs}\n\n`);
    process.stderr.write("Usage: dotf import <github-ssh-url> [--path <path>]\n");
    return 2;
  }

  const url = parsedArgs.url;
  if (!parseGithubSshUrl(url)) {
    process.stderr.write(
      `dotf: invalid GitHub SSH repository URL: ${url}\n` +
        "Expected: git@github.com:<owner>/<repo>.git (or an ssh:// URL)\n",
    );
    return 2;
  }

  const env = resolveDotfEnv();
  const prompt = new Prompt();
  try {
    const result = await importIndependentRepo(
      env,
      url,
      { path: parsedArgs.path },
      { prompt },
    );
    printImportResult(result);
    return 0;
  } catch (error) {
    if (error instanceof ImportError || error instanceof ConfigError) {
      process.stderr.write(`dotf: ${error.message}\n`);
      if (error instanceof ImportError && error.detail) {
        process.stderr.write(`${error.detail}\n`);
      }
      return 1;
    }
    if (error instanceof Error) {
      process.stderr.write(`dotf: ${error.message}\n`);
      return 1;
    }
    throw error;
  } finally {
    prompt.close();
  }
}

interface ParsedRestoreArgs {
  url: string;
  skipDeps: boolean;
}

async function handleRestore(argv: string[]): Promise<number> {
  const parsed = parseRestoreArgs(argv.slice(1));
  if (typeof parsed === "string") {
    process.stderr.write(`dotf: ${parsed}\n\n`);
    process.stderr.write("Usage: dotf restore <github-ssh-url> [--no-deps]\n");
    return 2;
  }

  const url = parsed.url;
  if (!parseGithubSshUrl(url)) {
    process.stderr.write(
      `dotf: invalid GitHub SSH repository URL: ${url}\n` +
        "Expected: git@github.com:<owner>/<repo>.git (or an ssh:// URL)\n",
    );
    return 2;
  }

  const env = resolveDotfEnv();
  const prompt = new Prompt();
  try {
    const result = await restoreMainRepo(env, url, { prompt });
    printRestoreResult(result);
    if (result.state === "imported" && !parsed.skipDeps) {
      return installRestoredDeps(env);
    }
    return 0;
  } catch (error) {
    if (error instanceof RestoreError) {
      process.stderr.write(`dotf: ${error.message}\n`);
      if (error.detail) {
        process.stderr.write(`${error.detail}\n`);
      }
      return 1;
    }
    if (error instanceof Error) {
      process.stderr.write(`dotf: ${error.message}\n`);
      return 1;
    }
    throw error;
  } finally {
    prompt.close();
  }
}

function parseRestoreArgs(args: string[]): ParsedRestoreArgs | string {
  let url: string | undefined;
  let skipDeps = false;

  for (const arg of args) {
    if (arg === "--no-deps") {
      skipDeps = true;
      continue;
    }
    if (arg.startsWith("-")) {
      return `unknown option: ${arg}`;
    }
    if (url === undefined) {
      url = arg;
      continue;
    }
    return `unexpected argument: ${arg}`;
  }

  if (url === undefined) {
    return "restore requires a GitHub SSH repository URL";
  }
  return { url, skipDeps };
}

function installRestoredDeps(env: ReturnType<typeof resolveDotfEnv>): number {
  const file = packagesFileForHome(env.home);
  if (!existsSync(file)) {
    process.stdout.write("deps        skipped (packages.txt not found)\n");
    return 0;
  }

  try {
    const result = installDeps(file, {});
    printDepsResult(result);
    return result.exitCode;
  } catch (error) {
    if (error instanceof DepsError) {
      process.stderr.write(`dotf: dependency installation failed: ${error.message}\n`);
      if (error.detail) {
        process.stderr.write(`${error.detail}\n`);
      }
      return 1;
    }
    if (error instanceof Error) {
      process.stderr.write(`dotf: dependency installation failed: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

interface ParsedImportArgs {
  url: string;
  path?: string;
}

function parseImportArgs(args: string[]): ParsedImportArgs | string {
  let url: string | undefined;
  let path: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--path") {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) {
        return "--path requires a value";
      }
      path = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--path=")) {
      path = arg.slice("--path=".length);
      if (!path) {
        return "--path requires a value";
      }
      continue;
    }
    if (arg.startsWith("-")) {
      return `unknown option: ${arg}`;
    }
    if (url === undefined) {
      url = arg;
      continue;
    }
    return `unexpected argument: ${arg}`;
  }

  if (url === undefined) {
    return "import requires a GitHub SSH repository URL";
  }
  return { url, path };
}

function printRemoteStatus(status: {
  url: string;
  state: "ok" | "empty";
  defaultBranch: string | null;
  head: string | null;
}): void {
  process.stdout.write(`repository  ${status.url}\n`);
  process.stdout.write(`status      ${status.state}\n`);
  process.stdout.write(`branch      ${status.defaultBranch ?? "-"}\n`);
  process.stdout.write(`head        ${status.head ?? "-"}\n`);
}

function printImportResult(result: ImportResult): void {
  process.stdout.write(`repository  ${result.url}\n`);
  process.stdout.write(`target      ${result.relativePath}\n`);
  process.stdout.write(`status      ${result.state}\n`);
  if (result.state !== "cancelled") {
    process.stdout.write(`registered  ${result.registration}\n`);
  }
  if (result.backupPath) {
    process.stdout.write(`backup      ${result.backupPath}\n`);
  }
}

function handleDeps(argv: string[]): number {
  const parsed = parseDepsArgs(argv.slice(1));
  if (typeof parsed === "string") {
    process.stderr.write(`dotf: ${parsed}\n\n`);
    process.stderr.write("Usage: dotf deps <file> [--dry-run]\n");
    return 2;
  }

  try {
    const result = installDeps(parsed.file, { dryRun: parsed.dryRun });
    printDepsResult(result);
    return result.exitCode;
  } catch (error) {
    if (error instanceof DepsError) {
      process.stderr.write(`dotf: ${error.message}\n`);
      if (error.detail) {
        process.stderr.write(`${error.detail}\n`);
      }
      return 1;
    }
    if (error instanceof Error) {
      process.stderr.write(`dotf: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

interface ParsedDepsArgs {
  file: string;
  dryRun: boolean;
}

function parseDepsArgs(args: string[]): ParsedDepsArgs | string {
  let file: string | undefined;
  let dryRun = false;

  for (const arg of args) {
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg.startsWith("-")) {
      return `unknown option: ${arg}`;
    }
    if (file === undefined) {
      file = arg;
      continue;
    }
    return `unexpected argument: ${arg}`;
  }

  if (file === undefined) {
    return "deps requires a package list file";
  }
  return { file, dryRun };
}

function printDepsResult(result: DepsResult): void {
  process.stdout.write(`file        ${result.file}\n`);
  process.stdout.write(`total       ${result.packages.length}\n`);
  if (result.missing.length > 0) {
    process.stdout.write(`missing     ${result.missing.join(", ")}\n`);
  }
  process.stdout.write(`status      ${result.status}\n`);
  if (result.status === "dry-run" && result.command) {
    process.stdout.write(`command     ${result.command.join(" ")}\n`);
  }
  if (result.status === "failed") {
    process.stdout.write(`exit        ${result.exitCode}\n`);
  }
}

function printRestoreResult(result: RestoreResult): void {
  process.stdout.write(`repository  ${result.url}\n`);
  process.stdout.write(`target      ${result.repoPath}\n`);
  process.stdout.write(`status      ${result.state}\n`);
  if (result.state !== "cancelled") {
    process.stdout.write(`branch      ${result.branch ?? "-"}\n`);
    process.stdout.write(`files       ${result.files}\n`);
  }
  if (result.backupPath) {
    process.stdout.write(`backup      ${result.backupPath}\n`);
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`dotf: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
