import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(
  new globalThis.URL("../dist/cli.js", import.meta.url),
);

function setup() {
  const root = mkdtempSync(join(tmpdir(), "dotf-repo-git-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const configPath = join(home, ".config/dotfiles/repos/config.tsv");

  const git = (args, cwd) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(
      result.status,
      0,
      `git ${args.join(" ")} failed: ${result.stderr}`,
    );
    return result.stdout;
  };

  const makeRepo = (relativePath, origin) => {
    const path = join(home, relativePath);
    mkdirSync(path, { recursive: true });
    git(["init", "-q", "-b", "main", path]);
    git(["config", "user.name", "Test"], path);
    git(["config", "user.email", "test@example.com"], path);
    if (origin) {
      git(["-C", path, "remote", "add", "origin", origin], root);
    }
    return path;
  };

  const runCli = (args, options = {}) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      cwd: options.cwd ?? root,
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        DOTFILES_REPO: join(home, ".dotfiles"),
      },
    });

  const writeConfig = (content) => {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, content, "utf8");
  };

  return {
    root,
    home,
    git,
    makeRepo,
    runCli,
    writeConfig,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("repo passthrough runs whitelisted git commands inside an independent repository", () => {
  const ctx = setup();
  try {
    const nvim = ctx.makeRepo(
      ".config/nvim",
      "git@github.com:Ly1to/lazy.nvim-config.git",
    );
    ctx.writeConfig(
      "# name\turl\tpath\n" +
        "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );
    mkdirSync(join(nvim, "lua/plugins"), { recursive: true });
    writeFileSync(join(nvim, "lua/plugins/foo.lua"), "return {}\n");

    const add = ctx.runCli(["repo", "nvim", "add", "lua/plugins/foo.lua"]);
    assert.equal(add.status, 0, add.stderr);
    assert.equal(
      ctx.git(["-C", nvim, "diff", "--cached", "--name-only"], ctx.root).trim(),
      "lua/plugins/foo.lua",
    );

    const commit = ctx.runCli([
      "repo",
      "nvim",
      "commit",
      "-m",
      "add plugin",
    ]);
    assert.equal(commit.status, 0, commit.stderr);
    assert.match(
      ctx.git(["-C", nvim, "log", "--oneline", "-1"], ctx.root),
      /add plugin/,
    );

    writeFileSync(join(nvim, "README.md"), "notes\n");
    const status = ctx.runCli(["repo", "nvim", "status", "--short"]);
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /\?\? README\.md/);
    assert.equal(readFileSync(join(nvim, "README.md"), "utf8"), "notes\n");
  } finally {
    ctx.cleanup();
  }
});

test("repo passthrough rejects git commands outside the allowlist", () => {
  const ctx = setup();
  try {
    const nvim = ctx.makeRepo(
      ".config/nvim",
      "git@github.com:Ly1to/lazy.nvim-config.git",
    );
    ctx.writeConfig(
      "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );

    const result = ctx.runCli(["repo", "nvim", "remote", "-v"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unsupported git command: remote/);
    assert.match(result.stderr, /Allowed git commands:/);
    assert.equal(
      ctx.git(["-C", nvim, "remote", "-v"], ctx.root).trim(),
      "origin\tgit@github.com:Ly1to/lazy.nvim-config.git (fetch)\n" +
        "origin\tgit@github.com:Ly1to/lazy.nvim-config.git (push)",
    );
  } finally {
    ctx.cleanup();
  }
});

test("repo passthrough reports unknown repository names", () => {
  const ctx = setup();
  try {
    ctx.writeConfig(
      "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );

    const result = ctx.runCli(["repo", "missing", "status"]);
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /independent repository not found in config\.tsv: missing/,
    );
  } finally {
    ctx.cleanup();
  }
});

test("repo passthrough reports repositories missing locally", () => {
  const ctx = setup();
  try {
    ctx.writeConfig(
      "mpv\tgit@github.com:Ly1to/mpv-config.git\t.config/mpv\n",
    );

    const result = ctx.runCli(["repo", "mpv", "status"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /repository is not available locally: mpv/);
    assert.match(result.stderr, /dotf sync|dotf import/);
  } finally {
    ctx.cleanup();
  }
});

test("repo passthrough requires a git command and propagates failures", () => {
  const ctx = setup();
  try {
    const nvim = ctx.makeRepo(
      ".config/nvim",
      "git@github.com:Ly1to/lazy.nvim-config.git",
    );
    ctx.writeConfig(
      "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );

    const missingCommand = ctx.runCli(["repo", "nvim"]);
    assert.equal(missingCommand.status, 2);
    assert.match(missingCommand.stderr, /requires a git command/);

    const failedAdd = ctx.runCli([
      "repo",
      "nvim",
      "add",
      "does-not-exist.lua",
    ]);
    assert.notEqual(failedAdd.status, 0);
    assert.equal(
      ctx.git(["-C", nvim, "status", "--porcelain"], ctx.root).trim(),
      "",
    );
  } finally {
    ctx.cleanup();
  }
});
