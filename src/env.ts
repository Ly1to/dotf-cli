import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export interface DotfEnv {
  home: string;
  repoPath: string;
  backupRoot: string;
}

function expandTilde(value: string, home: string): string {
  if (value === "~") {
    return home;
  }
  if (value.startsWith("~/")) {
    return join(home, value.slice(2));
  }
  return value;
}

export function resolveDotfEnv(
  env: NodeJS.ProcessEnv = process.env,
  systemHome: string = homedir(),
): DotfEnv {
  const homeValue = env.DOTFILES_HOME?.trim() || systemHome;
  const home = resolve(expandTilde(homeValue, systemHome));

  const repoValue = env.DOTFILES_REPO?.trim() || join(home, ".dotfiles");
  const repoPath = resolve(expandTilde(repoValue, systemHome));

  return {
    home,
    repoPath,
    backupRoot: join(home, ".dotfiles-backup"),
  };
}

/**
 * Resolve a user-supplied path relative to $DOTFILES_HOME.
 * Rejects paths outside the home/work-tree and the home directory itself.
 */
export function resolveTargetPath(
  env: DotfEnv,
  input: string,
): { absolute: string; relative: string } {
  const raw = input.trim();
  if (!raw) {
    throw new Error("target path is empty");
  }
  if (raw === "~" || raw.startsWith("~/")) {
    if (raw === "~") {
      throw new Error("target path cannot be $HOME itself");
    }
    return normalizeInsideHome(env, resolve(env.home, raw.slice(2)));
  }
  if (raw.startsWith("~")) {
    throw new Error(`unsupported home path: ${raw}`);
  }
  if (isAbsolute(raw)) {
    return normalizeInsideHome(env, resolve(raw));
  }
  return normalizeInsideHome(env, resolve(env.home, raw));
}

function normalizeInsideHome(
  env: DotfEnv,
  absolute: string,
): { absolute: string; relative: string } {
  const relativePath = relativeInside(env.home, absolute);
  if (relativePath === null || relativePath === "") {
    throw new Error(`target path must be inside ${env.home}`);
  }
  return {
    absolute,
    relative: relativePath.split("\\").join("/"),
  };
}

export function relativeInside(parent: string, child: string): string | null {
  const rel = relative(parent, child);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  return rel;
}

export function isSameOrInside(parent: string, child: string): boolean {
  return child === parent || relativeInside(parent, child) !== null;
}

export function isReservedTarget(env: DotfEnv, target: string): boolean {
  return (
    isSameOrInside(env.repoPath, target) ||
    isSameOrInside(env.backupRoot, target)
  );
}
