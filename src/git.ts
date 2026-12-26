import { spawnSync, type SpawnSyncReturns } from "node:child_process";

export interface GitResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: NodeJS.ErrnoException;
}

export type GitRunner = (args: string[], timeoutMs?: number) => GitResult;

export function runGit(args: string[], timeoutMs = 20_000): GitResult {
  const result: SpawnSyncReturns<string> = spawnSync("git", args, {
    encoding: "utf8",
    timeout: timeoutMs,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
    },
  });

  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error as NodeJS.ErrnoException | undefined,
  };
}
