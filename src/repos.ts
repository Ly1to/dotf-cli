import {
  existsSync,
  lstatSync,
  readdirSync,
} from "node:fs";
import { basename, join, relative, sep } from "node:path";
import {
  appendRepoEntry,
  configPath,
  isValidRepoName,
  readConfig,
  removeRepoEntries,
  type RepoEntry,
} from "./config.js";
import {
  isReservedTarget,
  resolveTargetPath,
  type DotfEnv,
} from "./env.js";
import { runGit, type GitRunner } from "./git.js";
import { githubRepoIdentity } from "./repo-url.js";

export class RepoError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "RepoError";
  }
}

export type CandidateStatus = "new" | "existing" | "conflict" | "skipped";

export interface RepoScanCandidate {
  status: CandidateStatus;
  name: string | null;
  url: string | null;
  path: string;
  reason?: string;
}

export interface RepoScanResult {
  root: string;
  rootExists: boolean;
  configFile: string;
  candidates: RepoScanCandidate[];
  toAdd: RepoEntry[];
}

export interface AddRepoResult {
  configFile: string;
  entry: RepoEntry;
  warnings: string[];
}

export interface RemoveRepoResult {
  configFile: string;
  removed: RepoEntry[];
}

export function scanRepos(
  env: DotfEnv,
  deps: { run?: GitRunner } = {},
): RepoScanResult {
  const run = deps.run ?? runGit;
  const root = join(env.home, ".config");
  const configFile = configPath(env.home);
  const entries = readConfig(env.home);
  const usedNames = new Set(entries.map((entry) => entry.name));
  const candidates: RepoScanCandidate[] = [];
  const toAdd: RepoEntry[] = [];

  let dirents;
  try {
    dirents = readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        root,
        rootExists: false,
        configFile,
        candidates,
        toAdd,
      };
    }
    throw new RepoError(
      `cannot read ${root}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  for (const dirent of [...dirents].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dirent.isDirectory()) {
      continue;
    }
    const absolutePath = join(root, dirent.name);
    if (!isGitWorkingRepo(absolutePath)) {
      continue;
    }
    const relativePath = relative(env.home, absolutePath).split(sep).join("/");

    if (isReservedTarget(env, absolutePath)) {
      candidates.push({
        status: "skipped",
        name: null,
        url: null,
        path: relativePath,
        reason: "reserved path",
      });
      continue;
    }

    const remoteResult = run(["-C", absolutePath, "remote", "get-url", "origin"]);
    const url = remoteResult.stdout.trim();
    if (remoteResult.status !== 0 || !url) {
      candidates.push({
        status: "skipped",
        name: null,
        url: null,
        path: relativePath,
        reason: "no origin remote",
      });
      continue;
    }

    const urlKey = repoUrlKey(url);
    const urlEntry = entries.find((entry) => repoUrlKey(entry.url) === urlKey);
    const pathEntry = entries.find(
      (entry) => existingEntryPath(env, entry) === absolutePath,
    );

    if (urlEntry && pathEntry && urlEntry.name === pathEntry.name) {
      candidates.push({
        status: "existing",
        name: urlEntry.name,
        url,
        path: relativePath,
      });
      continue;
    }

    if (urlEntry) {
      candidates.push({
        status: "conflict",
        name: urlEntry.name,
        url,
        path: relativePath,
        reason: `URL already registered at ${urlEntry.path}`,
      });
      continue;
    }

    if (pathEntry) {
      candidates.push({
        status: "conflict",
        name: pathEntry.name,
        url,
        path: relativePath,
        reason: `path already registered as "${pathEntry.name}" with a different URL`,
      });
      continue;
    }

    const name = nextAvailableName(dirent.name, usedNames);
    usedNames.add(name);
    const entry = { name, url, path: relativePath };
    toAdd.push(entry);
    candidates.push({
      status: "new",
      name,
      url,
      path: relativePath,
    });
  }

  return {
    root,
    rootExists: true,
    configFile,
    candidates,
    toAdd,
  };
}

export function writeScanEntries(env: DotfEnv, result: RepoScanResult): void {
  for (const entry of result.toAdd) {
    appendRepoEntry(env.home, entry);
  }
}

export function addRepoEntry(
  env: DotfEnv,
  name: string,
  url: string,
  rawPath: string,
): AddRepoResult {
  if (!isValidRepoName(name) || name === "add" || name === "rm") {
    throw new RepoError(`invalid repository name: ${name}`);
  }
  const cleanUrl = url.trim();
  if (!cleanUrl || /[\t\r\n]/.test(cleanUrl)) {
    throw new RepoError(`invalid repository URL: ${url}`);
  }

  let target;
  try {
    target = resolveTargetPath(env, rawPath);
  } catch (error) {
    throw new RepoError(
      `invalid repository path: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (isReservedTarget(env, target.absolute)) {
    throw new RepoError(`repository path is reserved: ${target.absolute}`);
  }

  const entries = readConfig(env.home);
  if (entries.some((entry) => entry.name === name)) {
    throw new RepoError(`repository name already exists: ${name}`);
  }
  const urlKey = repoUrlKey(cleanUrl);
  if (entries.some((entry) => repoUrlKey(entry.url) === urlKey)) {
    throw new RepoError(`repository URL already exists: ${cleanUrl}`);
  }
  if (
    entries.some(
      (entry) => existingEntryPath(env, entry) === target.absolute,
    )
  ) {
    throw new RepoError(`repository path already exists: ${target.relative}`);
  }

  const warnings: string[] = [];
  if (existsSync(target.absolute)) {
    let isDir = false;
    try {
      isDir = lstatSync(target.absolute).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir || !existsSync(join(target.absolute, ".git"))) {
      warnings.push(`path exists but is not a git repository: ${target.absolute}`);
    }
  }

  const entry: RepoEntry = {
    name,
    url: cleanUrl,
    path: target.relative,
  };
  appendRepoEntry(env.home, entry);
  return { configFile: configPath(env.home), entry, warnings };
}

export function removeRepos(
  env: DotfEnv,
  names: string[],
): RemoveRepoResult {
  const uniqueNames = [...new Set(names)];
  try {
    const removed = removeRepoEntries(env.home, uniqueNames);
    return { configFile: configPath(env.home), removed };
  } catch (error) {
    if (error instanceof Error) {
      throw new RepoError(error.message);
    }
    throw error;
  }
}

export function listRepos(env: DotfEnv): RepoEntry[] {
  return readConfig(env.home);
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

function existingEntryPath(env: DotfEnv, entry: RepoEntry): string | null {
  try {
    return resolveTargetPath(env, entry.path).absolute;
  } catch {
    return null;
  }
}

function repoUrlKey(url: string): string {
  return githubRepoIdentity(url) ?? url.trim();
}

function nextAvailableName(rawName: string, used: Set<string>): string {
  let base = rawName.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/, "");
  if (!base) {
    base = "repo";
  }
  if (!isValidRepoName(base) || base === "add" || base === "rm") {
    base = `repo-${base.replace(/[^A-Za-z0-9._-]/g, "")}`;
    if (base === "repo-") {
      base = "repo";
    }
  }

  let candidate = base;
  let suffix = 2;
  while (used.has(candidate) || candidate === "add" || candidate === "rm") {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}
