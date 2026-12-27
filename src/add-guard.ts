import { spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import process from "node:process";
import { readConfig } from "./config.js";
import type { DotfEnv } from "./env.js";
import { isSameOrInside, resolveTargetPath } from "./env.js";
import { matchesExcludePath } from "./exclude.js";

export function extractAddPaths(args: string[]): string[] {
  const paths: string[] = [];
  let afterSeparator = false;
  for (const arg of args) {
    if (!afterSeparator && arg === "--") {
      afterSeparator = true;
      continue;
    }
    if (!afterSeparator && arg.startsWith("-")) {
      continue;
    }
    paths.push(arg);
  }
  return paths;
}

export function precheckAdd(env: DotfEnv, addArgs: string[]): string | null {
  const rawPaths = extractAddPaths(addArgs);
  const rootRelative: string[] = [];
  let independentRepos: IndependentRepoPath[];
  try {
    independentRepos = loadIndependentRepoPaths(env);
  } catch (error) {
    return `cannot read config.tsv: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }

  for (const raw of rawPaths) {
    const absolute = resolveArgument(env, raw);

    if (absolute === join(env.home, ".gitconfig")) {
      return "refusing to track .gitconfig; use `dotf user <name> <email>` to configure git identity instead";
    }

    if (isSameOrInside(absolute, env.home)) {
      return "refusing broad pathspec targeting $HOME; pass explicit paths instead";
    }

    const manifestMatch = matchesExcludePath(env, absolute);
    if (manifestMatch) {
      return `path is excluded by excludes/paths.txt: ${manifestMatch}`;
    }

    const independentMatch = matchIndependentRepo(independentRepos, absolute);
    if (independentMatch) {
      return `refusing to add path inside independent repository "${independentMatch.name}" registered in config.tsv: ${independentMatch.relative}`;
    }

    const nestedRepo = findNestedRepo(env, absolute);
    if (nestedRepo) {
      return `refusing to add path inside nested git repository: ${nestedRepo}`;
    }

    if (isSameOrInside(env.home, absolute)) {
      const rel = relative(env.home, absolute).split(sep).join("/");
      if (rel) {
        rootRelative.push(rel);
      }
    }
  }

  if (rootRelative.length > 0) {
    const ignored = checkIgnored(env, rootRelative);
    if (ignored.length > 0) {
      return `path is excluded by git exclude rules:\n${ignored.join("\n")}`;
    }
  }

  return null;
}

export function getTrackedFiles(env: DotfEnv): Set<string> {
  const result = spawnSync(
    "git",
    [
      "--git-dir",
      env.repoPath,
      "--work-tree",
      env.home,
      "ls-files",
      "-z",
    ],
    {
      cwd: env.home,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  if (result.status !== 0) {
    return new Set();
  }
  return new Set(result.stdout.split("\0").filter(Boolean));
}

export function postcheckAdd(
  env: DotfEnv,
  before: Set<string>,
): { violations: string[] } {
  const after = getTrackedFiles(env);
  const newlyTracked = [...after].filter((file) => !before.has(file));
  if (newlyTracked.length === 0) {
    return { violations: [] };
  }

  let independentRepos: IndependentRepoPath[] = [];
  try {
    independentRepos = loadIndependentRepoPaths(env);
  } catch {
    independentRepos = [];
  }

  const violations: string[] = [];
  for (const file of newlyTracked) {
    if (file === ".gitconfig") {
      violations.push(file);
      continue;
    }
    const absolute = resolve(env.home, file);
    const manifestMatch = matchesExcludePath(env, absolute);
    if (manifestMatch) {
      violations.push(file);
      continue;
    }
    if (matchIndependentRepo(independentRepos, absolute)) {
      violations.push(file);
      continue;
    }
    if (findNestedRepo(env, absolute)) {
      violations.push(file);
      continue;
    }
    if (checkIgnored(env, [file]).length > 0) {
      violations.push(file);
    }
  }

  if (violations.length > 0) {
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
        ...violations,
      ],
      {
        cwd: env.home,
        stdio: "ignore",
      },
    );
  }

  return { violations };
}

interface IndependentRepoPath {
  name: string;
  relative: string;
  absolute: string;
}

function loadIndependentRepoPaths(env: DotfEnv): IndependentRepoPath[] {
  return readConfig(env.home).flatMap((entry) => {
    try {
      const target = resolveTargetPath(env, entry.path);
      return [{ name: entry.name, ...target }];
    } catch {
      return [];
    }
  });
}

function matchIndependentRepo(
  repos: IndependentRepoPath[],
  absolute: string,
): IndependentRepoPath | null {
  for (const repo of repos) {
    if (isSameOrInside(repo.absolute, absolute)) {
      return repo;
    }
  }
  return null;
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

function findNestedRepo(env: DotfEnv, absolute: string): string | null {
  let current = absolute;
  try {
    if (!lstatSync(absolute).isDirectory()) {
      current = dirname(absolute);
    }
  } catch {
    current = dirname(absolute);
  }

  while (isSameOrInside(env.home, current) && current !== env.home) {
    if (existsSync(join(current, ".git"))) {
      return relative(env.home, current).split(sep).join("/");
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

function checkIgnored(env: DotfEnv, paths: string[]): string[] {
  const result = spawnSync(
    "git",
    [
      "--git-dir",
      env.repoPath,
      "--work-tree",
      env.home,
      "check-ignore",
      "--no-index",
      "-v",
      "--",
      ...paths,
    ],
    {
      cwd: env.home,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  if (result.status !== 0) {
    return [];
  }
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}
