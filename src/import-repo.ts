import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  appendRepoEntry,
  isValidRepoName,
  readConfig,
  type RepoEntry,
} from "./config.js";
import {
  isReservedTarget,
  resolveTargetPath,
  type DotfEnv,
} from "./env.js";
import { runGit, type GitRunner } from "./git.js";
import { isAffirmative, type Prompter } from "./prompt.js";
import { githubRepoIdentity, parseGithubSshUrl } from "./repo-url.js";

export type RegistrationState = "existing" | "added" | "skipped";

export interface ImportOptions {
  path?: string;
}

export interface ImportDeps {
  prompt: Prompter;
  run?: GitRunner;
  now?: () => Date;
}

export interface ImportResult {
  state: "imported" | "already-imported" | "cancelled";
  url: string;
  target: string;
  relativePath: string;
  backupPath: string | null;
  registration: RegistrationState;
}

export class ImportError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "ImportError";
  }
}

export async function importIndependentRepo(
  env: DotfEnv,
  url: string,
  options: ImportOptions,
  deps: ImportDeps,
): Promise<ImportResult> {
  const parsed = parseGithubSshUrl(url);
  const identity = githubRepoIdentity(url);
  if (!parsed || !identity) {
    throw new ImportError(`invalid GitHub SSH repository URL: ${url}`);
  }

  const run = deps.run ?? runGit;
  const now = deps.now ?? (() => new Date());

  const entries = readConfig(env.home);
  const matched = entries.find(
    (entry) => githubRepoIdentity(entry.url) === identity,
  );

  const requested = await resolveRequestedPath(env, options.path, matched, deps.prompt);
  const target = resolveTargetPath(env, requested.path);

  if (isReservedTarget(env, target.absolute)) {
    throw new ImportError(`target path is reserved: ${target.absolute}`);
  }

  const targetState = inspectTarget(target.absolute, identity, run);

  if (targetState === "same-repo") {
    return {
      state: "already-imported",
      url,
      target: target.absolute,
      relativePath: target.relative,
      backupPath: null,
      registration: matched ? "existing" : "skipped",
    };
  }

  let plannedBackup: string | null = null;
  if (targetState === "conflict") {
    plannedBackup = backupPathFor(env, target.relative, now());
    const answer = await deps.prompt.question(
      `Target already exists: ${target.absolute}\n` +
        `Back it up to ${plannedBackup} and continue? [y/N] `,
    );
    if (!isAffirmative(answer)) {
      return {
        state: "cancelled",
        url,
        target: target.absolute,
        relativePath: target.relative,
        backupPath: null,
        registration: matched ? "existing" : "skipped",
      };
    }
  }

  const parent = dirname(target.absolute);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, ".dotf-import-"));

  try {
    const cloneResult = run(["clone", "--", url, staging], 120_000);
    if (cloneResult.error) {
      if (cloneResult.error.code === "ETIMEDOUT") {
        throw new ImportError("Timed out while cloning repository");
      }
      if (cloneResult.error.code === "ENOENT") {
        throw new ImportError("git executable not found");
      }
      throw new ImportError(`Failed to run git: ${cloneResult.error.message}`);
    }
    if (cloneResult.status !== 0) {
      throw new ImportError(
        `Failed to clone ${url}`,
        cloneResult.stderr.trim() || undefined,
      );
    }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }

  let movedBackup: string | null = null;
  try {
    if (targetState === "empty-dir") {
      rmdirSync(target.absolute);
    } else if (plannedBackup) {
      movedBackup = plannedBackup;
      mkdirSync(dirname(movedBackup), { recursive: true });
      renameSync(target.absolute, movedBackup);
    }
    renameSync(staging, target.absolute);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (movedBackup && !existsSync(target.absolute)) {
      try {
        renameSync(movedBackup, target.absolute);
      } catch {
        // Best effort rollback; keep the original error below.
      }
    }
    throw new ImportError(
      `Failed to place repository at ${target.absolute}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  let registration: RegistrationState = matched ? "existing" : "skipped";
  if (!matched) {
    const register = await deps.prompt.question(
      `Register this repository in config.tsv? [y/N] `,
    );
    if (isAffirmative(register)) {
      const name = await askRepoName(deps.prompt, parsed.repo, entries);
      const currentEntries = readConfig(env.home);
      if (currentEntries.some((entry) => entry.name === name)) {
        throw new ImportError(
          `Repository imported, but config.tsv already has a repository named "${name}"`,
        );
      }
      try {
        appendRepoEntry(env.home, { name, url, path: target.relative });
      } catch (error) {
        throw new ImportError(
          `Repository imported, but failed to update config.tsv: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      registration = "added";
    }
  }

  return {
    state: "imported",
    url,
    target: target.absolute,
    relativePath: target.relative,
    backupPath: movedBackup,
    registration,
  };
}

async function resolveRequestedPath(
  env: DotfEnv,
  explicitPath: string | undefined,
  matched: RepoEntry | undefined,
  prompt: Prompter,
): Promise<{ path: string }> {
  if (matched) {
    if (explicitPath !== undefined) {
      const explicit = resolveTargetPath(env, explicitPath);
      const expected = resolveTargetPath(env, matched.path);
      if (explicit.absolute !== expected.absolute) {
        throw new ImportError(
          `--path (${explicit.relative}) conflicts with config.tsv path for "${matched.name}" (${expected.relative})`,
        );
      }
    }
    return { path: matched.path };
  }

  if (explicitPath !== undefined) {
    return { path: explicitPath };
  }

  const answer = await prompt.question(
    `Target path (relative to $HOME, e.g. .config/nvim): `,
  );
  if (answer === null || answer.trim() === "") {
    throw new ImportError(
      "no target path provided; pass --path or add the repository to config.tsv first",
    );
  }
  return { path: answer.trim() };
}

async function askRepoName(
  prompt: Prompter,
  defaultName: string,
  entries: RepoEntry[],
): Promise<string> {
  let suggested = defaultName;
  let suffix = 2;
  while (
    entries.some((entry) => entry.name === suggested) ||
    suggested === "add" ||
    suggested === "rm"
  ) {
    suggested = `${defaultName}-${suffix}`;
    suffix += 1;
  }

  const answer = await prompt.question(`Repository name [${suggested}]: `);
  const name = (answer ?? "").trim() || suggested;
  if (
    !isValidRepoName(name) ||
    name === "add" ||
    name === "rm" ||
    entries.some((entry) => entry.name === name)
  ) {
    throw new ImportError(`invalid or duplicate repository name: ${name}`);
  }
  return name;
}

type TargetState = "none" | "empty-dir" | "same-repo" | "conflict";

function inspectTarget(
  target: string,
  identity: string,
  run: GitRunner,
): TargetState {
  let stats;
  try {
    stats = lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return "none";
    }
    throw new ImportError(
      `cannot inspect target path ${target}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (stats.isDirectory()) {
    let contents: string[] = [];
    try {
      contents = readdirSync(target);
    } catch (error) {
      throw new ImportError(
        `cannot read target path ${target}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    if (contents.length === 0) {
      return "empty-dir";
    }

    if (isGitRepository(target) && remoteMatches(target, identity, run)) {
      return "same-repo";
    }
  }

  return "conflict";
}

function isGitRepository(path: string): boolean {
  return existsSync(join(path, ".git"));
}

function remoteMatches(
  target: string,
  identity: string,
  run: GitRunner,
): boolean {
  const result = run(["-C", target, "remote", "get-url", "origin"]);
  if (result.status !== 0) {
    return false;
  }
  return githubRepoIdentity(result.stdout.trim()) === identity;
}

function backupPathFor(
  env: DotfEnv,
  relative: string,
  date: Date,
): string {
  const timestamp = formatTimestamp(date);
  let base = join(env.backupRoot, timestamp);
  let suffix = 2;
  while (existsSync(base)) {
    base = join(env.backupRoot, `${timestamp}-${suffix}`);
    suffix += 1;
  }
  return join(base, relative);
}

function formatTimestamp(date: Date): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}
