import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DotfEnv } from "./env.js";

export function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function backupBaseFor(env: DotfEnv, date: Date): string {
  const timestamp = formatTimestamp(date);
  let base = join(env.backupRoot, timestamp);
  let suffix = 2;
  while (existsSync(base)) {
    base = join(env.backupRoot, `${timestamp}-${suffix}`);
    suffix += 1;
  }
  return base;
}

export function backupPathFor(
  env: DotfEnv,
  relative: string,
  date: Date,
): string {
  return join(backupBaseFor(env, date), relative);
}
