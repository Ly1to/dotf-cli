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

    const add = ctx.runCli(["add", ".zshrc"], { cwd: ctx.home });
    assert.equal(add.status, 0, add.stderr);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]);
    assert.equal(files.stdout.trim(), ".zshrc");

    const commit = ctx.runCli(["commit", "-m", "init"], { cwd: ctx.home });
    assert.equal(commit.status, 0, commit.stderr);

    const log = ctx.runCli(["log", "--oneline"], { cwd: ctx.home });
    assert.equal(log.status, 0, log.stderr);
    assert.match(log.stdout, /init/);

    const bareStatus = ctx.runCli([], { cwd: ctx.home });
    assert.equal(bareStatus.status, 0, bareStatus.stderr);
    assert.match(bareStatus.stdout, /On branch main|working tree clean/);

    const shortStatus = ctx.runCli(["status", "--short"], { cwd: ctx.home });
    assert.equal(shortStatus.status, 0, shortStatus.stderr);
    assert.equal(shortStatus.stdout, "");
  } finally {
    ctx.cleanup();
  }
});

test("dotf add resolves relative paths from the current directory", () => {
  const ctx = setup();
  try {
    const yaziDir = join(ctx.home, ".config/yazi");
    mkdirSync(yaziDir, { recursive: true });
    writeFileSync(join(yaziDir, "yazi.toml"), "# yazi\n");
    writeFileSync(join(ctx.home, ".zshrc"), "# zsh\n");

    const add = ctx.runCli(["add", "yazi.toml"], { cwd: yaziDir });
    assert.equal(add.status, 0, add.stderr);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]);
    assert.equal(files.stdout.trim(), ".config/yazi/yazi.toml");
    assert.doesNotMatch(files.stdout, /\.zshrc/);
  } finally {
    ctx.cleanup();
  }
});

test("dotf propagates git exit code for failed command", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["add", "does-not-exist"], { cwd: ctx.home });
    assert.notEqual(result.status, 0);
  } finally {
    ctx.cleanup();
  }
});

test("dotf rejects git commands outside the allowlist", () => {
  const ctx = setup();
  try {
    writeFileSync(join(ctx.home, "keep.txt"), "keep\n");
    const result = ctx.runCli(["clean", "-fd"], { cwd: ctx.home });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unsupported git command: clean/);
    assert.match(result.stderr, /Allowed git commands:/);
    // The blocked command must not modify the work-tree.
    assert.equal(
      spawnSync("cat", [join(ctx.home, "keep.txt")], { encoding: "utf8" }).stdout,
      "keep\n",
    );
  } finally {
    ctx.cleanup();
  }
});

test("dotf allows read-only git commands in the allowlist", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["diff", "--stat"], { cwd: ctx.home });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    ctx.cleanup();
  }
});

test("dotf refuses to track .gitconfig via add", () => {
  const ctx = setup();
  try {
    writeFileSync(join(ctx.home, ".gitconfig"), "[user]\n\tname = Test\n");

    const explicit = ctx.runCli(["add", ".gitconfig"], { cwd: ctx.home });
    assert.equal(explicit.status, 1);
    assert.match(explicit.stderr, /refusing to track \.gitconfig/);
    assert.match(explicit.stderr, /dotf user <name> <email>/);
    assert.equal(
      ctx.git(["--git-dir", ctx.repoPath, "ls-files"]).stdout.trim(),
      "",
    );

    const forced = ctx.runCli(["add", "-f", ".gitconfig"], { cwd: ctx.home });
    assert.equal(forced.status, 1);
    assert.match(forced.stderr, /refusing to track \.gitconfig/);
  } finally {
    ctx.cleanup();
  }
});

test("dotf refuses broad pathspec targeting HOME", () => {
  const ctx = setup();
  try {
    writeFileSync(join(ctx.home, ".gitconfig"), "[user]\n\tname = Test\n");
    writeFileSync(join(ctx.home, ".zshrc"), "# zsh\n");

    const add = ctx.runCli(["add", "."], { cwd: ctx.home });
    assert.equal(add.status, 1);
    assert.match(add.stderr, /refusing broad pathspec targeting \$HOME/);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]).stdout;
    assert.doesNotMatch(files, /\.gitconfig/);
    assert.doesNotMatch(files, /\.zshrc/);
  } finally {
    ctx.cleanup();
  }
});

test("dotf add glob does not leave .gitconfig staged", () => {
  const ctx = setup();
  try {
    writeFileSync(join(ctx.home, ".gitconfig"), "[user]\n\tname = Test\n");
    writeFileSync(join(ctx.home, ".zshrc"), "# zsh\n");

    const add = ctx.runCli(["add", ".git*"], { cwd: ctx.home });
    assert.equal(add.status, 1);
    assert.match(add.stderr, /refusing to track \.gitconfig/);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]).stdout;
    assert.doesNotMatch(files, /\.gitconfig/);
  } finally {
    ctx.cleanup();
  }
});

test("dotf rejects adding a nested git repository path", () => {
  const ctx = setup();
  try {
    mkdirSync(join(ctx.home, ".config/nvim/.git"), { recursive: true });

    const add = ctx.runCli(["add", ".config/nvim"], { cwd: ctx.home });
    assert.equal(add.status, 1);
    assert.match(add.stderr, /nested git repository: \.config\/nvim/);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]).stdout;
    assert.equal(files.trim(), "");
  } finally {
    ctx.cleanup();
  }
});

test("dotf rejects adding a registered independent repository without exclude manifest", () => {
  const ctx = setup();
  try {
    mkdirSync(join(ctx.home, ".config/nvim/.git"), { recursive: true });
    writeFileSync(join(ctx.home, ".config/nvim/init.lua"), "return {}\n");
    mkdirSync(join(ctx.home, ".config/dotfiles/repos"), { recursive: true });
    writeFileSync(
      join(ctx.home, ".config/dotfiles/repos/config.tsv"),
      "# name\turl\tpath\n" +
        "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );

    const dirAdd = ctx.runCli(["add", ".config/nvim"], { cwd: ctx.home });
    assert.equal(dirAdd.status, 1);
    assert.match(
      dirAdd.stderr,
      /independent repository "nvim" registered in config\.tsv/,
    );

    const fileAdd = ctx.runCli(["add", ".config/nvim/init.lua"], {
      cwd: ctx.home,
    });
    assert.equal(fileAdd.status, 1);
    assert.match(
      fileAdd.stderr,
      /independent repository "nvim" registered in config\.tsv/,
    );

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]).stdout;
    assert.equal(files.trim(), "");
  } finally {
    ctx.cleanup();
  }
});

test("dotf removes registered independent repo files staged by a broad pathspec", () => {
  const ctx = setup();
  try {
    mkdirSync(join(ctx.home, ".config/plain"), { recursive: true });
    writeFileSync(join(ctx.home, ".config/plain/note.txt"), "note\n");
    mkdirSync(join(ctx.home, ".config/nvim/.git"), { recursive: true });
    writeFileSync(join(ctx.home, ".config/nvim/init.lua"), "return {}\n");
    mkdirSync(join(ctx.home, ".config/dotfiles/repos"), { recursive: true });
    writeFileSync(
      join(ctx.home, ".config/dotfiles/repos/config.tsv"),
      "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );

    const add = ctx.runCli(["add", ".config/*"], { cwd: ctx.home });
    assert.equal(add.status, 1);
    assert.match(add.stderr, /refusing to track protected path|excluded path/);

    const files = ctx.git(["--git-dir", ctx.repoPath, "ls-files"]).stdout;
    const tracked = files
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    assert.ok(tracked.includes(".config/plain/note.txt"));
    assert.ok(!tracked.some((file) => file.startsWith(".config/nvim")));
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
