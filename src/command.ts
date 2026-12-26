import { spawnSync } from "node:child_process";

export interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: NodeJS.ErrnoException;
}

export type CaptureRunner = (
  command: string,
  args: string[],
  timeoutMs?: number,
) => CommandResult;

export type InteractiveRunner = (
  command: string,
  args: string[],
) => CommandResult;

export function runCaptureCommand(
  command: string,
  args: string[],
  timeoutMs = 20_000,
): CommandResult {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: timeoutMs,
    env: {
      ...process.env,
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

export function runInteractiveCommand(
  command: string,
  args: string[],
): CommandResult {
  const result = spawnSync(command, args, {
    stdio: "inherit",
  });

  return {
    status: result.status,
    stdout: "",
    stderr: "",
    error: result.error as NodeJS.ErrnoException | undefined,
  };
}
