import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  isSameOrInside,
  resolveTargetPath,
  type DotfEnv,
} from "./env.js";
import {
  dotfilesDirForHome,
  excludesDirForHome,
} from "./layout.js";

export interface NormalizedExcludePath {
  absolute: string;
  relative: string;
}

export interface AppendExcludeResult {
  file: string;
  added: string[];
  existing: string[];
}

export interface AppendExcludeOptions {
  file?: string;
}

export function normalizeExcludeInput(
  env: DotfEnv,
  raw: string,
): NormalizedExcludePath {
  const target = resolveTargetPath(env, raw);
  const declarationsDir = dotfilesDirForHome(env.home);
  if (
    isSameOrInside(target.absolute, declarationsDir) ||
    isSameOrInside(declarationsDir, target.absolute)
  ) {
    throw new Error(
      `cannot exclude dotfiles declaration directory or its contents: ${target.absolute}`,
    );
  }
  return { absolute: target.absolute, relative: target.relative };
}

/**
 * List direct *.txt files under the excludes declaration directory, sorted by
 * name. Hidden files and subdirectories are ignored.
 */
export function listExcludeFiles(home: string): string[] {
  const dir = excludesDirForHome(home);
  if (!existsSync(dir)) {
    return [];
  }
  let dirents;
  try {
    dirents = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return dirents
    .filter(
      (dirent) =>
        dirent.isFile() &&
        !dirent.name.startsWith(".") &&
        dirent.name.endsWith(".txt"),
    )
    .map((dirent) => dirent.name)
    .sort((a, b) => a.localeCompare(b));
}

export function readExcludePaths(env: DotfEnv): string[] {
  const dir = excludesDirForHome(env.home);
  const paths: string[] = [];
  const seen = new Set<string>();

  for (const fileName of listExcludeFiles(env.home)) {
    const content = readFileSync(join(dir, fileName), "utf8");
    for (const line of content.split(/\r?\n/)) {
      const value = normalizeStoredPath(line.replace(/#.*$/, "").trim());
      if (!value || seen.has(value)) {
        continue;
      }
      seen.add(value);
      paths.push(value);
    }
  }
  return paths;
}

export function appendExcludePaths(
  env: DotfEnv,
  paths: NormalizedExcludePath[],
  options: AppendExcludeOptions = {},
): AppendExcludeResult {
  const fileName = normalizeExcludeFileName(options.file ?? "paths.txt");
  const file = join(excludesDirForHome(env.home), fileName);
  const existingContent = existsSync(file) ? readFileSync(file, "utf8") : "";
  const existingPaths = new Set(readExcludePaths(env));
  const added: string[] = [];
  const existing: string[] = [];

  for (const path of paths) {
    if (existingPaths.has(path.relative)) {
      existing.push(path.relative);
    } else {
      existingPaths.add(path.relative);
      added.push(path.relative);
    }
  }

  if (added.length === 0) {
    return { file, added, existing };
  }

  const prefix =
    existingContent.trim().length === 0
      ? "# paths excluded from main dotfiles repository\n"
      : existingContent;
  const separator = prefix.endsWith("\n") ? "" : "\n";
  const content = `${prefix}${separator}${added.join("\n")}\n`;

  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  writeFileSync(temporary, content, "utf8");
  renameSync(temporary, file);

  return { file, added, existing };
}

export function excludePatternsForEnv(env: DotfEnv): string[] {
  return readExcludePaths(env).map((relative) => {
    const absolute = resolve(env.home, relative);
    let isDirectory = false;
    try {
      isDirectory = lstatSync(absolute).isDirectory();
    } catch {
      isDirectory = false;
    }
    return `/${escapeGitignore(relative)}${isDirectory ? "/" : ""}`;
  });
}

export function matchesExcludePath(env: DotfEnv, absolutePath: string): string | null {
  for (const relative of readExcludePaths(env)) {
    const excluded = resolve(env.home, relative);
    if (isSameOrInside(excluded, absolutePath)) {
      return relative;
    }
  }
  return null;
}

function normalizeExcludeFileName(value: string): string {
  if (
    !value ||
    value.startsWith(".") ||
    value.includes("/") ||
    value.includes("\\") ||
    !value.endsWith(".txt")
  ) {
    throw new Error(
      `invalid exclude file name: ${value} (expected <name>.txt in excludes/)`,
    );
  }
  return value;
}

function normalizeStoredPath(value: string): string {
  return value.replace(/^\/+/, "").replace(/\/+$/, "");
}

function escapeGitignore(relative: string): string {
  return relative
    .replace(/\\/g, "\\\\")
    .replace(/([*?[\]])/g, "\\$1");
}
