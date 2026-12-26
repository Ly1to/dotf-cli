import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));

function setup() {
  const root = mkdtempSync(join(tmpdir(), "dotf-main-test-"));
  const home = join(root, "home");
  const repoPath = join(home, ".dotfiles");
  mkdirSync(repoPath, { recursive: true });

  const init = spawnSync("git", ["init", "-q", "--bare", "-b", "main", repoPath], {
    encoding: "utf8",
  });
  assert.equal(init.status, 0, init.stderr);
  for (const [key, value] of [
    ["status.showUntrackedFiles", "no"],
    ["user.name", "Test"],
    ["user.email", "test@example.com"],
  ]) {
    const result = spawnSync(
      "git",
      ["--git-dir", repoPath, "config", "--local", key, value],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
  }

  const runCli = (args, options = {}) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      cwd: options.cwd ?? root,
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        DOTFILES_REPO: repoPath,
      },
    });

  return {
    root,
    home,
    repoPath,
    runCli,
    git: (args) =>
      spawnSync("git", args, { encoding: "utf8" }),
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("dotf passes git commands to the main bare repository", () => {
  const ctx = setup();
  try {
    writeFileSync(join(ctx.home, ".zshrc"), "export EDITOR=nvim\n");

    // Run from a directory outside $HOME to verify git uses $DOTFILES_HOME as work-tree.
    const add = ctx.runCli(["add", ".zshrc"], { cwd: ctx.root });
    assert.equal(add.status, 0, add.stderr);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]);
    assert.equal(files.stdout.trim(), ".zshrc");

    const commit = ctx.runCli(["commit", "-m", "init"], { cwd: ctx.root });
    assert.equal(commit.status, 0, commit.stderr);

    const log = ctx.runCli(["log", "--oneline"], { cwd: ctx.root });
    assert.equal(log.status, 0, log.stderr);
    assert.match(log.stdout, /init/);

    const bareStatus = ctx.runCli([], { cwd: ctx.root });
    assert.equal(bareStatus.status, 0, bareStatus.stderr);
    assert.match(bareStatus.stdout, /On branch main|working tree clean/);

    const shortStatus = ctx.runCli(["status", "--short"], { cwd: ctx.root });
    assert.equal(shortStatus.status, 0, shortStatus.stderr);
    assert.equal(shortStatus.stdout, "");
  } finally {
    ctx.cleanup();
  }
});

test("dotf propagates git exit code for failed command", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["add", "does-not-exist"], { cwd: ctx.root });
    assert.notEqual(result.status, 0);
  } finally {
    ctx.cleanup();
  }
});

test("dotf reports missing main repository before running git", () => {
  const root = mkdtempSync(join(tmpdir(), "dotf-main-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  try {
    const result = spawnSync(process.execPath, [CLI, "status"], {
      encoding: "utf8",
      cwd: root,
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        DOTFILES_REPO: join(home, ".dotfiles"),
      },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /dotfiles repository not found/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
