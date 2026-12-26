import assert from "node:assert/strict";
import test from "node:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));

function setup() {
  const root = mkdtempSync(join(tmpdir(), "dotf-init-test-"));
  const home = join(root, "home");
  const repoPath = join(home, ".dotfiles");
  mkdirSync(home, { recursive: true });

  const git = (args, options = {}) =>
    spawnSync("git", args, {
      encoding: "utf8",
      ...options,
    });

  const runCli = (args) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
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
    git,
    runCli,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("dotf init creates a bare main repository with config and excludes", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["init"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      initialized/);
    assert.match(result.stdout, /branch      main/);

    assert.equal(existsSync(ctx.repoPath), true);
    assert.equal(
      ctx.git(["--git-dir", ctx.repoPath, "rev-parse", "--is-bare-repository"]).stdout.trim(),
      "true",
    );
    assert.equal(
      ctx.git(["--git-dir", ctx.repoPath, "symbolic-ref", "HEAD"]).stdout.trim(),
      "refs/heads/main",
    );
    assert.equal(
      ctx.git([
        "--git-dir",
        ctx.repoPath,
        "config",
        "--local",
        "status.showUntrackedFiles",
      ]).stdout.trim(),
      "no",
    );

    const exclude = readFileSync(join(ctx.repoPath, "info/exclude"), "utf8");
    assert.match(exclude, /\/\.dotfiles\//);
    assert.match(exclude, /\/\.dotfiles-backup\//);
    assert.match(exclude, /^\/\.gitconfig$/m);

    const head = ctx.git(["--git-dir", ctx.repoPath, "rev-parse", "--verify", "HEAD"]);
    assert.notEqual(head.status, 0);
  } finally {
    ctx.cleanup();
  }
});

test("dotf init is idempotent and preserves existing content", () => {
  const ctx = setup();
  try {
    const first = ctx.runCli(["init"]);
    assert.equal(first.status, 0, first.stderr);

    const excludePath = join(ctx.repoPath, "info/exclude");
    writeFileSync(
      excludePath,
      `${readFileSync(excludePath, "utf8")}# custom\n.custom-keep/\n`,
      "utf8",
    );

    const second = ctx.runCli(["init"]);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /status      already-initialized/);
    assert.match(readFileSync(excludePath, "utf8"), /\.custom-keep\//);
    assert.equal(
      ctx.git([
        "--git-dir",
        ctx.repoPath,
        "config",
        "--local",
        "status.showUntrackedFiles",
      ]).stdout.trim(),
      "no",
    );
  } finally {
    ctx.cleanup();
  }
});

test("dotf init accepts an existing empty directory", () => {
  const ctx = setup();
  try {
    mkdirSync(ctx.repoPath, { recursive: true });
    const result = ctx.runCli(["init"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      initialized/);
  } finally {
    ctx.cleanup();
  }
});

test("dotf init refuses a non-empty non-git directory", () => {
  const ctx = setup();
  try {
    mkdirSync(ctx.repoPath, { recursive: true });
    writeFileSync(join(ctx.repoPath, "keep.txt"), "keep\n");

    const result = ctx.runCli(["init"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not an empty directory or bare repository/);
    assert.equal(readFileSync(join(ctx.repoPath, "keep.txt"), "utf8"), "keep\n");
  } finally {
    ctx.cleanup();
  }
});

test("dotf init refuses an existing non-bare git repository", () => {
  const ctx = setup();
  try {
    mkdirSync(ctx.repoPath, { recursive: true });
    const init = ctx.git(["init", "-q", ctx.repoPath]);
    assert.equal(init.status, 0, init.stderr);

    const result = ctx.runCli(["init"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not an empty directory or bare repository/);
    assert.deepEqual(readdirSync(ctx.repoPath), [".git"]);
  } finally {
    ctx.cleanup();
  }
});

test("dotf init rejects unexpected arguments", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["init", "--force"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /init does not accept arguments/);
  } finally {
    ctx.cleanup();
  }
});
