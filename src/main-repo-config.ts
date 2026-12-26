import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import type { DotfEnv } from "./env.js";
import { excludePatternsForEnv } from "./exclude.js";
import { relativeInside } from "./env.js";

/**
 * Ensure the main repository's info/exclude contains built-in protected paths
 * plus paths recorded in the tracked excludes/paths.txt manifest.
 */
export function ensureExcludeFile(env: DotfEnv, repoPath: string): void {
  const excludePath = join(repoPath, "info", "exclude");
  const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  const wanted: string[] = ["/.gitconfig"];

  const repoRel = relativeInside(env.home, env.repoPath);
  if (repoRel !== null) {
    wanted.push(`/${repoRel.split(sep).join("/")}/`);
  }
  const backupRel = relativeInside(env.home, env.backupRoot);
  if (backupRel !== null) {
    wanted.push(`/${backupRel.split(sep).join("/")}/`);
  }
  wanted.push(...excludePatternsForEnv(env));

  const existingLines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = [...new Set(wanted)].filter((line) => !existingLines.has(line));
  if (missing.length === 0) {
    return;
  }

  mkdirSync(dirname(excludePath), { recursive: true });
  const separator = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync(
    excludePath,
    `${existing}${separator}${missing.join("\n")}\n`,
    "utf8",
  );
}
