#!/usr/bin/env node
import { realpathSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseGithubSshUrl } from "./repo-url.js";
import { getRemoteStatus, RemoteStatusError } from "./remote-status.js";

const VERSION = "0.1.0";

const HELP = `dotf - dotfiles repository manager

Usage:
  dotf status <github-ssh-url>   Show status of a GitHub dotfiles repository
  dotf help                      Show this help
  dotf --version                 Show version

Examples:
  dotf status git@github.com:Ly1to/Ly1to-dotfiles.git

Environment:
  GIT_TERMINAL_PROMPT is disabled for remote queries to avoid hanging on prompts.
`;

export function main(argv: string[]): number {
  if (argv.length === 0 || argv[0] === "help" || argv[0] === "--help" || argv[0] === "-h") {
    process.stdout.write(HELP);
    return 0;
  }

  if (argv[0] === "--version" || argv[0] === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  if (argv[0] !== "status") {
    process.stderr.write(`dotf: unknown command: ${argv[0]}\n\n`);
    process.stderr.write(HELP);
    return 2;
  }

  if (argv.length !== 2) {
    process.stderr.write("dotf: status requires exactly one GitHub SSH repository URL\n\n");
    process.stderr.write("Usage: dotf status <github-ssh-url>\n");
    return 2;
  }

  const url = argv[1]!;
  const parsed = parseGithubSshUrl(url);
  if (!parsed) {
    process.stderr.write(
      `dotf: invalid GitHub SSH repository URL: ${url}\n` +
        "Expected: git@github.com:<owner>/<repo>.git (or an ssh:// URL)\n",
    );
    return 2;
  }

  try {
    const status = getRemoteStatus(url);
    printRemoteStatus(status);
    return 0;
  } catch (error) {
    if (error instanceof RemoteStatusError) {
      process.stdout.write(`repository  ${url}\n`);
      process.stdout.write("status      unreachable\n");
      process.stdout.write(`error       ${error.message}\n`);
      return 1;
    }
    throw error;
  }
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
  process.exitCode = main(process.argv.slice(2));
}
