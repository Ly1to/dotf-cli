import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { reposConfigPath } from "./layout.js";

export interface RepoEntry {
  name: string;
  url: string;
  path: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function configPath(home: string): string {
  return reposConfigPath(home);
}

export function parseConfig(content: string): RepoEntry[] {
  const entries: RepoEntry[] = [];

  const lines = content.split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return;
    }

    const fields = line.split("\t");
    if (fields.length !== 3) {
      throw new ConfigError(
        `invalid config.tsv line ${index + 1}: expected 3 tab-separated fields (name, url, path)`,
      );
    }

    const [name, url, path] = fields.map((field) => field.trim());
    if (!name || !url || !path) {
      throw new ConfigError(
        `invalid config.tsv line ${index + 1}: fields must not be empty`,
      );
    }

    if (entries.some((entry) => entry.name === name)) {
      throw new ConfigError(
        `invalid config.tsv line ${index + 1}: duplicate repository name "${name}"`,
      );
    }

    entries.push({ name, url, path });
  });

  return entries;
}

export function readConfig(home: string): RepoEntry[] {
  const path = configPath(home);
  if (!existsSync(path)) {
    return [];
  }
  return parseConfig(readFileSync(path, "utf8"));
}

export function appendRepoEntry(home: string, entry: RepoEntry): void {
  const path = configPath(home);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  const prefix = existing.trim().length === 0 ? "# name\turl\tpath\n" : existing;
  const separator = prefix.endsWith("\n") ? "" : "\n";
  const content = `${prefix}${separator}${entry.name}\t${entry.url}\t${entry.path}\n`;

  writeConfigContent(home, content);
}

export function removeRepoEntries(
  home: string,
  names: string[],
): RepoEntry[] {
  const path = configPath(home);
  if (!existsSync(path)) {
    throw new ConfigError(`config.tsv not found: ${path}`);
  }

  const content = readFileSync(path, "utf8");
  const entries = parseConfig(content);
  const removeNames = new Set(names);
  const existingNames = new Set(entries.map((entry) => entry.name));
  const missing = [...removeNames].filter((name) => !existingNames.has(name));
  if (missing.length > 0) {
    throw new ConfigError(
      `repository not found in config.tsv: ${missing.join(", ")}`,
    );
  }

  const removed: RepoEntry[] = [];
  const keptLines: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      keptLines.push(line);
      continue;
    }
    const name = line.split("\t")[0]?.trim() ?? "";
    if (removeNames.has(name)) {
      const entry = entries.find((item) => item.name === name);
      if (entry) {
        removed.push(entry);
      }
      continue;
    }
    keptLines.push(line);
  }

  writeConfigContent(home, keptLines.join("\n"));
  return removed;
}

function writeConfigContent(home: string, content: string): void {
  const path = configPath(home);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  writeFileSync(temporary, content, "utf8");
  renameSync(temporary, path);
}

export function isValidRepoName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name);
}
