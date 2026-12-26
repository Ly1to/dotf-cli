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
import type { DotfEnv } from "./env.js";
import { isSameOrInside } from "./env.js";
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

  const violations: string[] = [];
  for (const file of newlyTracked) {
    if (file === ".gitconfig") {
      violations.push(file);
      continue;
    }
    const manifestMatch = matchesExcludePath(env, resolve(env.home, file));
    if (manifestMatch) {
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
