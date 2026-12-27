#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { getTrackedFiles } from "./add-guard.js";
import { ConfigError, configPath } from "./config.js";
import {
  basePackagesFileForHome,
  DepsError,
  installDeps,
  installDepsFiles,
  parsePackageFile,
  type DepsResult,
  type MultiDepsResult,
} from "./deps.js";
import { resolveDotfEnv } from "./env.js";
import {
  appendExcludePaths,
  normalizeExcludeInput,
} from "./exclude.js";
import {
  importIndependentRepo,
  ImportError,
  type ImportResult,
} from "./import-repo.js";
import { isAffirmative, Prompt } from "./prompt.js";
import {
  initMainRepo,
  InitError,
  type InitResult,
} from "./init.js";
import { ensureExcludeFile } from "./main-repo-config.js";
import { runMainGit } from "./main-repo.js";
import { runRepoGit } from "./repo-git.js";
import { parseGithubSshUrl } from "./repo-url.js";
import {
  discoverOptionalPackageFiles,
  selectOptionalPackageFiles,
} from "./restore-deps.js";
import {
  addRepoEntry,
  listRepos,
  removeRepos,
  RepoError,
  scanRepos,
  writeScanEntries,
  type RepoScanResult,
} from "./repos.js";
import { restoreMainRepo, RestoreError, type RestoreResult } from "./restore-main.js";
import { getRemoteStatus, RemoteStatusError } from "./remote-status.js";
import { syncRepos, SyncError, type SyncResult } from "./sync.js";
import {
  getGlobalGitUser,
  setGlobalGitUser,
  UserError,
  type GitUser,
} from "./user.js";

function readVersion(): string {
  try {
    const raw = readFileSync(
      new URL("../package.json", import.meta.url),
      "utf8",
    );
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fall through to the placeholder version.
  }
  return "0.0.0";
}

const VERSION = readVersion();

const HELP = `dotf - dotfiles repository manager

Usage:
  dotf [--help|-h]               Show this help
  dotf --version|-v              Show version
  dotf                           Run git status on the main dotfiles repository
  dotf <git-cmd> [args...]       Run an allowed git command on the main repository
                                 Allowed: add, checkout, commit, diff, fetch, log, mv,
                                 pull, push, reset, rm, show, status
  dotf init                      Initialize the local main bare repository
  dotf user [<name> <email>]     Show or set global git user.name and user.email
  dotf exclude [--file <name.txt>] <path...>
                                 Record paths excluded from the main repository
  dotf status <github-ssh-url>   Show status of a GitHub dotfiles repository
  dotf import <github-ssh-url> [--path <path>]
                                 Import an independent config repository into $HOME
  dotf repos                     List registered independent repositories
  dotf repos scan [--write]      Scan $DOTFILES_HOME/.config (non-recursive)
  dotf repo add <name> <url> <path>
                                 Manually register an independent repository
  dotf repo rm <name...>         Remove repository entries from config.tsv
  dotf repo <name> <git-cmd> [args...]
                                 Run an allowed git command in an independent repository
  dotf sync                      Sync main and registered independent repositories
  dotf restore <github-ssh-url> [--no-deps]
                                 Import the main dotfiles repository and install dependencies
  dotf deps <file> [--dry-run]    Install missing packages from a plain-text list via pacman

Examples:
  dotf status
  dotf add -p
  dotf commit -m "update config"
  dotf log --oneline
  dotf init
  dotf exclude .config/nvim
  dotf user
  dotf user LycOorWSL elst.george7@gmail.com
  dotf repos
  dotf repos scan
  dotf repos scan --write
  dotf repo add nvim git@github.com:Ly1to/lazy.nvim-config.git .config/nvim
  dotf repo rm nvim
  dotf repo nvim log --oneline
  dotf sync
  dotf status git@github.com:Ly1to/Ly1to-dotfiles.git
  dotf import git@github.com:Ly1to/lazy.nvim-config.git --path .config/nvim
  dotf restore git@github.com:Ly1to/Ly1to-dotfiles.git
  dotf deps ~/.config/dotfiles/packages/base.txt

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

  if (argv[0] === "user") {
    return handleUser(argv);
  }

  if (argv[0] === "exclude") {
    return handleExclude(argv);
  }

  if (argv[0] === "repos") {
    return handleRepos(argv);
  }

  if (argv[0] === "repo") {
    return handleRepo(argv);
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

  if (argv[0] === "sync") {
    return handleSync(argv);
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

async function handleRepos(argv: string[]): Promise<number> {
  const env = resolveDotfEnv();
  const args = argv.slice(1);

  if (args.length === 0) {
    try {
      const entries = listRepos(env);
      process.stdout.write(`config      ${configPath(env.home)}\n`);
      process.stdout.write(`entries     ${entries.length}\n`);
      for (const entry of entries) {
        process.stdout.write(`  ${entry.name}\t${entry.path}\t${entry.url}\n`);
      }
      return 0;
    } catch (error) {
      return reportRepoError(error);
    }
  }

  if (args[0] !== "scan") {
    process.stderr.write(`dotf: unknown repos subcommand: ${args[0]}\n\n`);
    process.stderr.write("Usage: dotf repos [scan [--write]]\n");
    return 2;
  }

  let write = false;
  for (const arg of args.slice(1)) {
    if (arg === "--write") {
      write = true;
      continue;
    }
    if (arg.startsWith("-")) {
      process.stderr.write(`dotf: unknown option: ${arg}\n\n`);
      process.stderr.write("Usage: dotf repos scan [--write]\n");
      return 2;
    }
    process.stderr.write(`dotf: unexpected argument: ${arg}\n`);
    return 2;
  }

  let result: RepoScanResult;
  try {
    result = scanRepos(env);
  } catch (error) {
    return reportRepoError(error);
  }

  printScanResult(result);

  if (result.toAdd.length === 0) {
    process.stdout.write("status      no-changes\n");
    return 0;
  }

  if (write) {
    try {
      writeScanEntries(env, result);
    } catch (error) {
      return reportRepoError(error);
    }
    process.stdout.write(`added       ${result.toAdd.length}\n`);
    process.stdout.write("status      written\n");
    return 0;
  }

  if (process.stdin.isTTY) {
    const prompt = new Prompt();
    try {
      const answer = await prompt.question(
        "Write new entries to config.tsv? [y/N] ",
      );
      if (!isAffirmative(answer)) {
        process.stdout.write("status      cancelled\n");
        return 0;
      }
      writeScanEntries(env, result);
      process.stdout.write(`added       ${result.toAdd.length}\n`);
      process.stdout.write("status      written\n");
      return 0;
    } catch (error) {
      return reportRepoError(error);
    } finally {
      prompt.close();
    }
  }

  process.stdout.write("status      preview\n");
  return 0;
}

function printScanResult(result: RepoScanResult): void {
  process.stdout.write(`root        ${result.root}\n`);
  process.stdout.write(`config      ${result.configFile}\n`);
  process.stdout.write(`found       ${result.candidates.length}\n`);
  for (const candidate of result.candidates) {
    const parts = [
      candidate.status.padEnd(8),
      candidate.path,
      candidate.name ?? "-",
      candidate.url ?? "-",
    ];
    const detail = candidate.reason ? `  (${candidate.reason})` : "";
    process.stdout.write(`  ${parts.join("  ")}${detail}\n`);
  }
  process.stdout.write(`to-add      ${result.toAdd.length}\n`);
}

function handleRepo(argv: string[]): number {
  const env = resolveDotfEnv();
  const args = argv.slice(1);

  if (args.length === 0) {
    process.stderr.write("dotf: repo requires a subcommand\n\n");
    process.stderr.write(
      "Usage: dotf repo add <name> <url> <path> | dotf repo rm <name...> | dotf repo <name> <git-args...>\n",
    );
    return 2;
  }

  const subcommand = args[0];
  const rest = args.slice(1);

  if (subcommand === "add") {
    if (rest.length !== 3) {
      process.stderr.write("dotf: repo add requires <name> <url> <path>\n\n");
      process.stderr.write("Usage: dotf repo add <name> <url> <path>\n");
      return 2;
    }
    try {
      const result = addRepoEntry(env, rest[0]!, rest[1]!, rest[2]!);
      for (const warning of result.warnings) {
        process.stderr.write(`dotf: warning: ${warning}\n`);
      }
      process.stdout.write(`config      ${result.configFile}\n`);
      process.stdout.write("status      added\n");
      process.stdout.write(`name        ${result.entry.name}\n`);
      process.stdout.write(`url         ${result.entry.url}\n`);
      process.stdout.write(`path        ${result.entry.path}\n`);
      return 0;
    } catch (error) {
      return reportRepoError(error);
    }
  }

  if (subcommand === "rm") {
    if (rest.length === 0) {
      process.stderr.write("dotf: repo rm requires at least one name\n\n");
      process.stderr.write("Usage: dotf repo rm <name...>\n");
      return 2;
    }
    try {
      const result = removeRepos(env, rest);
      process.stdout.write(`config      ${result.configFile}\n`);
      process.stdout.write("status      removed\n");
      process.stdout.write(
        `removed     ${result.removed.map((entry) => entry.name).join(", ")}\n`,
      );
      return 0;
    } catch (error) {
      return reportRepoError(error);
    }
  }

  const gitArgs = args.slice(1);
  if (gitArgs.length === 0) {
    process.stderr.write(`dotf: repo ${subcommand} requires a git command\n\n`);
    process.stderr.write("Usage: dotf repo <name> <git-args...>\n");
    return 2;
  }
  return runRepoGit(env, subcommand!, gitArgs);
}

function reportRepoError(error: unknown): number {
  if (error instanceof RepoError || error instanceof ConfigError) {
    process.stderr.write(`dotf: ${error.message}\n`);
    return 1;
  }
  if (error instanceof Error) {
    process.stderr.write(`dotf: ${error.message}\n`);
    return 1;
  }
  throw error;
}

function handleUser(argv: string[]): number {
  const args = argv.slice(1);
  try {
    if (args.length === 0) {
      const user = getGlobalGitUser();
      printGitUser(user, "global");
      return 0;
    }
    if (args.length === 2) {
      const user = setGlobalGitUser(args[0]!, args[1]!);
      printGitUser(user, "global");
      process.stdout.write("status      updated\n");
      return 0;
    }
    process.stderr.write("dotf: user expects either no arguments or <name> <email>\n\n");
    process.stderr.write("Usage: dotf user [<name> <email>]\n");
    return 2;
  } catch (error) {
    if (error instanceof UserError) {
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

function printGitUser(user: GitUser, scope: string): void {
  process.stdout.write(`user.name   ${user.name ?? "-"}\n`);
  process.stdout.write(`user.email  ${user.email ?? "-"}\n`);
  process.stdout.write(`scope       ${scope}\n`);
}

function printMissingGitUserHint(): void {
  try {
    const user = getGlobalGitUser();
    if (!user.name || !user.email) {
      process.stdout.write(
        "user        not configured (run: dotf user <name> <email>)\n",
      );
    }
  } catch {
    // The restore itself succeeded; do not fail on an identity check error.
  }
}

function handleExclude(argv: string[]): number {
  const args = argv.slice(1);
  const rawPaths: string[] = [];
  let fileName: string | undefined;
  let afterSeparator = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (!afterSeparator && arg === "--") {
      afterSeparator = true;
      continue;
    }
    if (!afterSeparator && (arg === "--file" || arg.startsWith("--file="))) {
      let value: string | undefined;
      if (arg === "--file") {
        value = args[i + 1];
        if (value === undefined || value.startsWith("-")) {
          process.stderr.write("dotf: --file requires a value\n\n");
          process.stderr.write("Usage: dotf exclude [--file <name.txt>] <path...>\n");
          return 2;
        }
        i += 1;
      } else {
        value = arg.slice("--file=".length);
        if (!value) {
          process.stderr.write("dotf: --file requires a value\n\n");
          process.stderr.write("Usage: dotf exclude [--file <name.txt>] <path...>\n");
          return 2;
        }
      }
      fileName = value;
      continue;
    }
    if (!afterSeparator && arg.startsWith("-")) {
      process.stderr.write(`dotf: unknown option: ${arg}\n\n`);
      process.stderr.write("Usage: dotf exclude [--file <name.txt>] <path...>\n");
      return 2;
    }
    rawPaths.push(arg);
  }

  if (rawPaths.length === 0) {
    process.stderr.write("dotf: exclude requires at least one path\n\n");
    process.stderr.write("Usage: dotf exclude [--file <name.txt>] <path...>\n");
    return 2;
  }

  const env = resolveDotfEnv();
  if (!existsSync(env.repoPath)) {
    process.stderr.write(`dotf: dotfiles repository not found at ${env.repoPath}\n`);
    process.stderr.write(
      "Run `dotf init` or `dotf restore <github-ssh-url>` first.\n",
    );
    return 1;
  }

  let normalized;
  try {
    normalized = rawPaths.map((raw) => normalizeExcludeInput(env, raw));
  } catch (error) {
    if (error instanceof Error) {
      process.stderr.write(`dotf: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  try {
    const result = appendExcludePaths(env, normalized, { file: fileName });
    ensureExcludeFile(env, env.repoPath);

    const tracked = getTrackedFiles(env);
    for (const path of normalized) {
      const isTracked = [...tracked].some(
        (file) => file === path.relative || file.startsWith(`${path.relative}/`),
      );
      if (isTracked) {
        process.stderr.write(
          `dotf: warning: path is already tracked by the main repository: ${path.relative}\n`,
        );
      }
    }

    process.stdout.write(`config      ${result.file}\n`);
    process.stdout.write(`exclude     ${join(env.repoPath, "info", "exclude")}\n`);
    process.stdout.write(
      `status      ${result.added.length > 0 ? "excluded" : "already-excluded"}\n`,
    );
    if (result.added.length > 0) {
      process.stdout.write(`added       ${result.added.join(", ")}\n`);
    }
    if (result.existing.length > 0) {
      process.stdout.write(`existing    ${result.existing.join(", ")}\n`);
    }
    return 0;
  } catch (error) {
    if (error instanceof Error) {
      process.stderr.write(`dotf: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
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
    if (result.state !== "cancelled") {
      printMissingGitUserHint();
    }
    if (result.state === "imported" && !parsed.skipDeps) {
      return await installRestoredDeps(env, prompt);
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

async function installRestoredDeps(
  env: ReturnType<typeof resolveDotfEnv>,
  prompt: Prompt,
): Promise<number> {
  const baseFile = basePackagesFileForHome(env.home);
  let exitCode = 0;

  if (!existsSync(baseFile)) {
    process.stdout.write("deps        skipped (base.txt not found)\n");
  } else {
    let packages: string[];
    try {
      packages = parsePackageFile(readFileSync(baseFile, "utf8"));
    } catch (error) {
      return reportDepsFailure(error);
    }

    if (packages.length === 0) {
      process.stdout.write("deps        skipped (base.txt has no packages)\n");
    } else {
      try {
        const result = installDeps(baseFile, {});
        printDepsResult(result);
        exitCode = result.exitCode;
        if (exitCode !== 0) {
          return exitCode;
        }
      } catch (error) {
        return reportDepsFailure(error);
      }
    }
  }

  const optional = discoverOptionalPackageFiles(env.home);
  if (optional.length === 0) {
    return exitCode;
  }

  const selected = await selectOptionalPackageFiles(optional, {
    prompt,
    interactive: Boolean(process.stdin.isTTY),
    out: (text) => process.stdout.write(text),
  });
  if (selected.length === 0) {
    return exitCode;
  }

  try {
    const result = installDepsFiles(selected, {});
    printMultiDepsResult(result);
    return result.exitCode;
  } catch (error) {
    return reportDepsFailure(error);
  }
}

function reportDepsFailure(error: unknown): number {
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

function handleSync(argv: string[]): number {
  const args = argv.slice(1);
  if (args.length > 0) {
    process.stderr.write(`dotf: unexpected argument: ${args[0]}\n\n`);
    process.stderr.write("Usage: dotf sync\n");
    return 2;
  }

  try {
    const result = syncRepos(resolveDotfEnv());
    printSyncResult(result);
    return result.failed > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof SyncError || error instanceof ConfigError) {
      process.stderr.write(`dotf: ${error.message}\n`);
      if (error instanceof SyncError && error.detail) {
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

function printSyncResult(result: SyncResult): void {
  for (const item of result.items) {
    process.stdout.write(`repository  ${item.name}\n`);
    process.stdout.write(`path        ${item.path}\n`);
    process.stdout.write(`status      ${item.status}\n`);
    if (item.detail) {
      process.stdout.write(`detail      ${item.detail}\n`);
    }
  }
  process.stdout.write(`failed      ${result.failed}\n`);
  process.stdout.write(`result      ${result.failed > 0 ? "failed" : "ok"}\n`);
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

function printMultiDepsResult(result: MultiDepsResult): void {
  process.stdout.write(`files       ${result.files.join(", ")}\n`);
  process.stdout.write(`total       ${result.packages.length}\n`);
  if (result.missing.length > 0) {
    process.stdout.write(`missing     ${result.missing.join(", ")}\n`);
  }
  process.stdout.write(`status      ${result.status}\n`);
  if (result.status === "failed") {
    process.stdout.write(`exit        ${result.exitCode}\n`);
  }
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
