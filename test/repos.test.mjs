import assert from "node:assert/strict";
import test from "node:test";
import {
  existsSync,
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

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));

function setup() {
  const root = mkdtempSync(join(tmpdir(), "dotf-repos-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const configPath = join(home, ".config/dotfiles/repos/config.tsv");

  const git = (args) => {
    const result = spawnSync("git", args, { encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
    return result;
  };

  const makeRepo = (relativePath, origin) => {
    const path = join(home, relativePath);
    mkdirSync(path, { recursive: true });
    git(["init", "-q", "-b", "main", path]);
    if (origin) {
      git(["-C", path, "remote", "add", "origin", origin]);
    }
    return path;
  };

  const runCli = (args, options = {}) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      input: options.input ?? "",
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        DOTFILES_REPO: join(home, ".dotfiles"),
      },
    });

  return {
    root,
    home,
    configPath,
    git,
    makeRepo,
    runCli,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function writeConfig(ctx, content) {
  mkdirSync(dirname(ctx.configPath), { recursive: true });
  writeFileSync(ctx.configPath, content, "utf8");
}

test("repos scan only scans direct children of .config without writing by default", () => {
  const ctx = setup();
  try {
    ctx.makeRepo(".config/nvim", "git@github.com:Ly1to/lazy.nvim-config.git");
    ctx.makeRepo(".config/mpv", "git@github.com:Ly1to/mpv-config.git");
    ctx.makeRepo(".config/noorigin");
    mkdirSync(join(ctx.home, ".config/plain"), { recursive: true });
    ctx.makeRepo(".config/group/nested", "git@github.com:Ly1to/nested-config.git");

    const result = ctx.runCli(["repos", "scan"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      preview/);
    assert.match(result.stdout, /\.config\/nvim/);
    assert.match(result.stdout, /\.config\/mpv/);
    assert.match(result.stdout, /\.config\/noorigin/);
    assert.match(result.stdout, /no origin remote/);
    assert.doesNotMatch(result.stdout, /\.config\/group\/nested/);
    assert.doesNotMatch(result.stdout, /\.config\/plain/);
    assert.equal(existsSync(ctx.configPath), false);
  } finally {
    ctx.cleanup();
  }
});

test("repos scan --write appends new repositories and preserves existing config", () => {
  const ctx = setup();
  try {
    writeConfig(
      ctx,
      [
        "# keep this comment",
        "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim",
        "old\tgit@github.com:Ly1to/old-config.git\t.config/missing",
        "",
      ].join("\n"),
    );
    ctx.makeRepo(".config/nvim", "git@github.com:Ly1to/lazy.nvim-config.git");
    ctx.makeRepo(".config/mpv", "git@github.com:Ly1to/mpv-config.git");
    ctx.makeRepo(".config/conflict", "git@github.com:Ly1to/old-config.git");

    const result = ctx.runCli(["repos", "scan", "--write"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      written/);
    assert.match(result.stdout, /existing/);
    assert.match(result.stdout, /conflict/);
    assert.match(result.stdout, /added       1/);

    const content = readFileSync(ctx.configPath, "utf8");
    assert.match(content, /# keep this comment/);
    assert.match(
      content,
      /^nvim\tgit@github\.com:Ly1to\/lazy\.nvim-config\.git\t\.config\/nvim$/m,
    );
    assert.match(
      content,
      /^old\tgit@github\.com:Ly1to\/old-config\.git\t\.config\/missing$/m,
    );
    assert.match(
      content,
      /^mpv\tgit@github\.com:Ly1to\/mpv-config\.git\t\.config\/mpv$/m,
    );
    assert.doesNotMatch(content, /\.config\/conflict/);
  } finally {
    ctx.cleanup();
  }
});

test("repos scan with no changes reports no-changes", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["repos", "scan", "--write"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      no-changes/);
    assert.equal(existsSync(ctx.configPath), false);
  } finally {
    ctx.cleanup();
  }
});

test("repo add writes a valid entry and validates input", () => {
  const ctx = setup();
  try {
    const add = ctx.runCli([
      "repo",
      "add",
      "nvim",
      "git@github.com:Ly1to/lazy.nvim-config.git",
      ".config/nvim",
    ]);
    assert.equal(add.status, 0, add.stderr);
    assert.match(add.stdout, /status      added/);
    assert.match(
      readFileSync(ctx.configPath, "utf8"),
      /^nvim\tgit@github\.com:Ly1to\/lazy\.nvim-config\.git\t\.config\/nvim$/m,
    );

    const dupName = ctx.runCli([
      "repo",
      "add",
      "nvim",
      "git@github.com:Ly1to/other.git",
      ".config/other",
    ]);
    assert.equal(dupName.status, 1);
    assert.match(dupName.stderr, /name already exists/);

    const dupUrl = ctx.runCli([
      "repo",
      "add",
      "other",
      "git@github.com:Ly1to/lazy.nvim-config.git",
      ".config/other",
    ]);
    assert.equal(dupUrl.status, 1);
    assert.match(dupUrl.stderr, /URL already exists/);

    const outside = ctx.runCli([
      "repo",
      "add",
      "escape",
      "git@github.com:Ly1to/escape.git",
      "../outside",
    ]);
    assert.equal(outside.status, 1);
    assert.match(outside.stderr, /inside/);

    const reserved = ctx.runCli([
      "repo",
      "add",
      "main",
      "git@github.com:Ly1to/dotfiles.git",
      ".dotfiles",
    ]);
    assert.equal(reserved.status, 1);
    assert.match(reserved.stderr, /reserved/);

    const reservedName = ctx.runCli([
      "repo",
      "add",
      "add",
      "git@github.com:Ly1to/x.git",
      ".config/x",
    ]);
    assert.equal(reservedName.status, 1);
    assert.match(reservedName.stderr, /invalid repository name/);
  } finally {
    ctx.cleanup();
  }
});

test("repo add accepts absolute path inside HOME and nonexistent path", () => {
  const ctx = setup();
  try {
    const path = join(ctx.home, ".local/share/app");
    const result = ctx.runCli([
      "repo",
      "add",
      "app",
      "https://github.com/Ly1to/app.git",
      path,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const content = readFileSync(ctx.configPath, "utf8");
    assert.match(
      content,
      /^app\thttps:\/\/github\.com\/Ly1to\/app\.git\t\.local\/share\/app$/m,
    );
  } finally {
    ctx.cleanup();
  }
});

test("repo add warns when path exists but is not a git repository", () => {
  const ctx = setup();
  try {
    mkdirSync(join(ctx.home, ".config/notgit"), { recursive: true });
    const result = ctx.runCli([
      "repo",
      "add",
      "notgit",
      "git@github.com:Ly1to/notgit.git",
      ".config/notgit",
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /warning: path exists but is not a git repository/);
  } finally {
    ctx.cleanup();
  }
});

test("repo rm removes entries while preserving comments and other entries", () => {
  const ctx = setup();
  try {
    writeConfig(
      ctx,
      [
        "# header",
        "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim",
        "mpv\tgit@github.com:Ly1to/mpv-config.git\t.config/mpv",
        "",
      ].join("\n"),
    );
    ctx.makeRepo(".config/nvim", "git@github.com:Ly1to/lazy.nvim-config.git");

    const rm = ctx.runCli(["repo", "rm", "nvim"]);
    assert.equal(rm.status, 0, rm.stderr);
    assert.match(rm.stdout, /status      removed/);
    assert.match(rm.stdout, /removed     nvim/);
    const content = readFileSync(ctx.configPath, "utf8");
    assert.match(content, /# header/);
    assert.doesNotMatch(content, /^nvim\t/m);
    assert.match(content, /^mpv\t/m);
    // Removing a manifest entry must not delete the local repository.
    assert.equal(existsSync(join(ctx.home, ".config/nvim/.git")), true);

    const missing = ctx.runCli(["repo", "rm", "missing"]);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /repository not found/);
  } finally {
    ctx.cleanup();
  }
});

test("repos lists registered entries", () => {
  const ctx = setup();
  try {
    writeConfig(
      ctx,
      "nvim\tgit@github.com:Ly1to/lazy.nvim-config.git\t.config/nvim\n",
    );
    const result = ctx.runCli(["repos"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /entries     1/);
    assert.match(result.stdout, /nvim\t\.config\/nvim\tgit@github\.com:Ly1to\/lazy\.nvim-config\.git/);
  } finally {
    ctx.cleanup();
  }
});
