import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parseGithubSshUrl } from "../dist/repo-url.js";
import { getRemoteStatus, RemoteStatusError } from "../dist/remote-status.js";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

test("parseGithubSshUrl accepts common GitHub SSH forms", () => {
  assert.deepEqual(parseGithubSshUrl("git@github.com:Ly1to/Ly1to-dotfiles.git"), {
    owner: "Ly1to",
    repo: "Ly1to-dotfiles",
    url: "git@github.com:Ly1to/Ly1to-dotfiles.git",
  });
  assert.equal(
    parseGithubSshUrl("git@github.com:Ly1to/Ly1to-dotfiles")?.repo,
    "Ly1to-dotfiles",
  );
  assert.equal(
    parseGithubSshUrl("ssh://git@github.com/Ly1to/Ly1to-dotfiles.git")?.owner,
    "Ly1to",
  );
  assert.equal(
    parseGithubSshUrl("ssh://git@ssh.github.com:443/Ly1to/Ly1to-dotfiles.git")?.repo,
    "Ly1to-dotfiles",
  );
});

test("parseGithubSshUrl rejects non-GitHub-SSH URLs", () => {
  assert.equal(parseGithubSshUrl("https://github.com/Ly1to/Ly1to-dotfiles.git"), null);
  assert.equal(parseGithubSshUrl("git@gitlab.com:Ly1to/Ly1to-dotfiles.git"), null);
  assert.equal(parseGithubSshUrl("git@github.com:only-one-part.git"), null);
  assert.equal(parseGithubSshUrl("git@github.com:owner/repo/extra.git"), null);
  assert.equal(parseGithubSshUrl(""), null);
});

test("getRemoteStatus parses a non-empty repository", () => {
  const result = getRemoteStatus("git@github.com:owner/repo.git", () => ({
    status: 0,
    stdout:
      "ref: refs/heads/main\tHEAD\n" +
      "0123456789abcdef0123456789abcdef01234567\tHEAD\n",
    stderr: "",
  }));

  assert.deepEqual(result, {
    url: "git@github.com:owner/repo.git",
    state: "ok",
    defaultBranch: "main",
    head: "0123456789abcdef0123456789abcdef01234567",
  });
});

test("getRemoteStatus treats empty ls-remote output as empty repository", () => {
  const result = getRemoteStatus("git@github.com:owner/repo.git", () => ({
    status: 0,
    stdout: "",
    stderr: "",
  }));

  assert.deepEqual(result, {
    url: "git@github.com:owner/repo.git",
    state: "empty",
    defaultBranch: null,
    head: null,
  });
});

test("getRemoteStatus reports unreachable repository", () => {
  assert.throws(
    () =>
      getRemoteStatus("git@github.com:owner/repo.git", () => ({
        status: 128,
        stdout: "",
        stderr: "git@github.com: Permission denied (publickey).\n",
      })),
    (error) =>
      error instanceof RemoteStatusError &&
      error.message.includes("SSH authentication failed") &&
      error.detail?.includes("Permission denied"),
  );
});

test("CLI prints remote status output", () => {
  const result = spawnSync(process.execPath, [CLI, "status", "not-a-url"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /invalid GitHub SSH repository URL/);
});

test("CLI help exits successfully", () => {
  const result = spawnSync(process.execPath, [CLI, "--help"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /dotf status <github-ssh-url>/);
});

test("CLI version matches package.json", () => {
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const result = spawnSync(process.execPath, [CLI, "--version"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), pkg.version);
});
