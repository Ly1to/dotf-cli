export interface GithubSshRepo {
  owner: string;
  repo: string;
  /** URL as provided by the user, used for git commands. */
  url: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9._-]+$/;

/**
 * Parse a GitHub SSH clone URL.
 *
 * Supported forms:
 *   git@github.com:owner/repo.git
 *   git@ssh.github.com:owner/repo.git
 *   ssh://git@github.com[:22]/owner/repo.git
 *   ssh://git@ssh.github.com[:443]/owner/repo.git
 *
 * The `.git` suffix is optional.
 */
export function parseGithubSshUrl(input: string): GithubSshRepo | null {
  if (!input || /\s/.test(input)) {
    return null;
  }

  let path: string | null = null;

  const scpMatch = /^git@(github\.com|ssh\.github\.com):(.+)$/.exec(input);
  if (scpMatch) {
    path = scpMatch[2] ?? null;
  } else {
    const sshMatch = /^ssh:\/\/git@(github\.com|ssh\.github\.com)(?::\d+)?\/(.+)$/.exec(input);
    if (sshMatch) {
      path = sshMatch[2] ?? null;
    }
  }

  if (!path) {
    return null;
  }

  const normalizedPath = path.endsWith(".git") ? path.slice(0, -4) : path;
  const parts = normalizedPath.split("/");
  if (parts.length !== 2) {
    return null;
  }

  const [owner, repo] = parts;
  if (!owner || !repo || !OWNER.test(owner) || !REPO.test(repo)) {
    return null;
  }
  if (repo === "." || repo === ".." || repo.startsWith(".") || repo.endsWith(".git")) {
    return null;
  }

  return { owner, repo, url: input };
}

/**
 * Normalize a GitHub repository URL to a case-insensitive identity.
 * Supports SSH forms from parseGithubSshUrl and GitHub HTTPS URLs,
 * so entries in config.tsv match regardless of protocol.
 */
export function githubRepoIdentity(input: string): string | null {
  const ssh = parseGithubSshUrl(input);
  if (ssh) {
    return `github.com/${ssh.owner}/${ssh.repo}`.toLowerCase();
  }

  const httpsMatch = /^(?:https?:\/\/)?github\.com\/([^/\s]+)\/([^/\s]+)\/?$/i.exec(
    input.trim(),
  );
  if (!httpsMatch) {
    return null;
  }

  const owner = httpsMatch[1] ?? "";
  let repo = httpsMatch[2] ?? "";
  if (repo.endsWith(".git")) {
    repo = repo.slice(0, -4);
  }
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") {
    return null;
  }
  return `github.com/${owner}/${repo}`.toLowerCase();
}
