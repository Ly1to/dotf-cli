import { runGit, type GitRunner } from "./git.js";

export interface GitUser {
  name: string | null;
  email: string | null;
}

export class UserError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "UserError";
  }
}

export function getGlobalGitUser(run: GitRunner = runGit): GitUser {
  return {
    name: getGlobalValue(run, "user.name"),
    email: getGlobalValue(run, "user.email"),
  };
}

export function setGlobalGitUser(
  rawName: string,
  rawEmail: string,
  run: GitRunner = runGit,
): GitUser {
  const name = validateValue(rawName, "name");
  const email = validateValue(rawEmail, "email");

  setGlobalValue(run, "user.name", name);
  setGlobalValue(run, "user.email", email);

  return { name, email };
}

function getGlobalValue(run: GitRunner, key: string): string | null {
  const result = run(["config", "--global", "--get", key]);
  if (result.error) {
    if (result.error.code === "ENOENT") {
      throw new UserError("git executable not found");
    }
    throw new UserError(`Failed to run git: ${result.error.message}`);
  }
  if (result.status === 1) {
    return null;
  }
  if (result.status !== 0) {
    throw new UserError(
      `Failed to read global git config (${key})`,
      result.stderr.trim() || undefined,
    );
  }
  const value = result.stdout.trim();
  return value || null;
}

function setGlobalValue(run: GitRunner, key: string, value: string): void {
  const result = run(["config", "--global", "--replace-all", key, value]);
  if (result.error) {
    if (result.error.code === "ENOENT") {
      throw new UserError("git executable not found");
    }
    throw new UserError(`Failed to run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new UserError(
      `Failed to set global git config (${key})`,
      result.stderr.trim() || undefined,
    );
  }
}

function validateValue(raw: string, label: string): string {
  const value = raw.trim();
  if (!value) {
    throw new UserError(`git ${label} must not be empty`);
  }
  if (/[\r\n\0]/.test(value)) {
    throw new UserError(`git ${label} must not contain newlines`);
  }
  return value;
}
