import { resolve } from "node:path";

export function dotfilesDirForHome(home: string): string {
  return resolve(home, ".config", "dotfiles");
}

export function reposConfigPath(home: string): string {
  return resolve(dotfilesDirForHome(home), "repos", "config.tsv");
}

export function packagesDirForHome(home: string): string {
  return resolve(dotfilesDirForHome(home), "packages");
}

export function basePackagesPath(home: string): string {
  return resolve(packagesDirForHome(home), "base.txt");
}

export function excludesDirForHome(home: string): string {
  return resolve(dotfilesDirForHome(home), "excludes");
}

export function excludesPathsPath(home: string): string {
  return resolve(excludesDirForHome(home), "paths.txt");
}
