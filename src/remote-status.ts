import { runGit, type GitRunner } from "./git.js";

export type RemoteState = "ok" | "empty";

export interface RemoteStatus {
  url: string;
  state: RemoteState;
  defaultBranch: string | null;
  head: string | null;
}

export class RemoteStatusError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "RemoteStatusError";
  }
}

/**
 * Query a remote repository without cloning it.
 * Uses `git ls-remote --symref <url> HEAD` so only reachability and HEAD are needed.
 */
export function getRemoteStatus(
  url: string,
  run: GitRunner = runGit,
): RemoteStatus {
  const result = run(["ls-remote", "--symref", url, "HEAD"]);

  if (result.error) {
    if (result.error.code === "ETIMEDOUT") {
      throw new RemoteStatusError("Timed out while contacting the repository");
    }
    if (result.error.code === "ENOENT") {
      throw new RemoteStatusError("git executable not found");
    }
    throw new RemoteStatusError(
      `Failed to run git: ${result.error.message}`,
    );
  }

  if (result.status !== 0) {
    throw new RemoteStatusError(
      describeGitFailure(result.stderr),
      result.stderr.trim() || undefined,
    );
  }

  const lines = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { url, state: "empty", defaultBranch: null, head: null };
  }

  let defaultBranch: string | null = null;
  let head: string | null = null;

  for (const line of lines) {
    const symref = /^ref:\s+refs\/heads\/(.+)\tHEAD$/.exec(line);
    if (symref) {
      defaultBranch = symref[1] ?? null;
      continue;
    }
    const hash = /^([0-9a-f]{40,64})\tHEAD$/.exec(line);
    if (hash) {
      head = hash[1] ?? null;
    }
  }

  if (!head) {
    return { url, state: "empty", defaultBranch, head: null };
  }

  return { url, state: "ok", defaultBranch, head };
}

function describeGitFailure(stderr: string): string {
  const text = stderr.trim();

  if (/permission denied \(publickey\)/i.test(text)) {
    return "Repository unreachable: SSH authentication failed (check your SSH key)";
  }
  if (/could not resolve hostname/i.test(text)) {
    return "Repository unreachable: could not resolve hostname";
  }
  if (/repository not found|does not appear to be a git repository/i.test(text)) {
    return "Repository unreachable: repository not found or access denied";
  }
  if (/connection (timed out|refused)/i.test(text)) {
    return "Repository unreachable: connection failed";
  }

  const firstLine = text.split(/\r?\n/).find(Boolean);
  return firstLine
    ? `Repository unreachable: ${firstLine}`
    : "Repository unreachable";
}
