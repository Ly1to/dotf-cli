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

function git(args, cwd) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed: ${result.stderr}`,
  );
  return result.stdout;
}

function makeRepo(root, name, files) {
  const repo = join(root, name);
  mkdirSync(repo, { recursive: true });
  git(["init", "-q", "-b", "main"], repo);
  git(["config", "user.name", "Test"], repo);
  git(["config", "user.email", "test@example.com"], repo);
  writeFiles(repo, files);
  git(["add", "-A"], repo);
  git(["commit", "-qm", "init"], repo);
  return repo;
}

function writeFiles(base, files) {
  for (const [relative, content] of Object.entries(files)) {
    const path = join(base, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

function commitFiles(repo, message, files) {
  writeFiles(repo, files);
  git(["add", "-A"], repo);
  git(["commit", "-qm", message], repo);
}

function setupMainFromSource(root, home, repoPath, source) {
  git(["clone", "-q", "--bare", source, repoPath]);
  git(["--git-dir", repoPath, "config", "status.showUntrackedFiles", "no"]);
  git(["--git-dir", repoPath, "--work-tree", home, "checkout", "HEAD", "--", "."]);
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), "dotf-sync-test-"));
  const home = join(root, "home");
  const repoPath = join(home, ".dotfiles");
  mkdirSync(home, { recursive: true });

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
    runCli,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function writeConfig(home, entries) {
  const configDir = join(home, ".config/dotfiles/repos");
  mkdirSync(configDir, { recursive: true });
  const lines = ["# name\turl\tpath"];
  for (const [name, url, path] of entries) {
    lines.push(`${name}\t${url}\t${path}`);
  }
  writeFileSync(
    join(configDir, "config.tsv"),
    `${lines.join("\n")}\n`,
    "utf8",
  );
}

test("sync fast-forwards the main repository and restores missing files", () => {
  const ctx = setup();
  try {
    const source = makeRepo(ctx.root, "source", {
      ".zshrc": "old zsh\n",
      ".config/a.txt": "a\n",
    });
    setupMainFromSource(ctx.root, ctx.home, ctx.repoPath, source);

    commitFiles(source, "update", {
      ".zshrc": "new zsh\n",
      ".config/c.txt": "c\n",
    });
    rmSync(join(ctx.home, ".config/a.txt"));

    const result = ctx.runCli(["sync"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /repository\s+main/);
    assert.match(result.stdout, /status\s+updated/);
    assert.match(result.stdout, /restored 1 missing file/);
    assert.match(result.stdout, /result\s+ok/);
    assert.equal(readFileSync(join(ctx.home, ".zshrc"), "utf8"), "new zsh\n");
    assert.equal(
      readFileSync(join(ctx.home, ".config/a.txt"), "utf8"),
      "a\n",
    );
    assert.equal(
      readFileSync(join(ctx.home, ".config/c.txt"), "utf8"),
      "c\n",
    );

    const again = ctx.runCli(["sync"]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /status\s+up-to-date/);
  } finally {
    ctx.cleanup();
  }
});

test("sync clones, checks and fast-forwards independent repositories", () => {
  const ctx = setup();
  try {
    git(["init", "-q", "--bare", "-b", "main", ctx.repoPath], ctx.root);
    const source = makeRepo(ctx.root, "nvim", {
      "init.lua": "v1\n",
    });
    writeConfig(ctx.home, [["nvim", source, ".config/nvim"]]);

    const clone = ctx.runCli(["sync"]);
    assert.equal(clone.status, 0, clone.stderr);
    assert.match(clone.stdout, /repository\s+nvim/);
    assert.match(clone.stdout, /status\s+cloned/);
    assert.equal(
      readFileSync(join(ctx.home, ".config/nvim/init.lua"), "utf8"),
      "v1\n",
    );

    const again = ctx.runCli(["sync"]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /status\s+up-to-date/);

    commitFiles(source, "v2", { "init.lua": "v2\n" });
    const updated = ctx.runCli(["sync"]);
    assert.equal(updated.status, 0, updated.stderr);
    assert.match(updated.stdout, /status\s+updated/);
    assert.equal(
      readFileSync(join(ctx.home, ".config/nvim/init.lua"), "utf8"),
      "v2\n",
    );
  } finally {
    ctx.cleanup();
  }
});

test("sync refuses to overwrite local changes in independent repositories", () => {
  const ctx = setup();
  try {
    git(["init", "-q", "--bare", "-b", "main", ctx.repoPath], ctx.root);
    const source = makeRepo(ctx.root, "nvim", { "init.lua": "v1\n" });
    writeConfig(ctx.home, [["nvim", source, ".config/nvim"]]);

    assert.equal(ctx.runCli(["sync"]).status, 0);
    commitFiles(source, "v2", { "init.lua": "v2\n" });
    writeFileSync(join(ctx.home, ".config/nvim/init.lua"), "local\n");

    const result = ctx.runCli(["sync"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /status\s+failed/);
    assert.match(result.stdout, /local changes/);
    assert.match(result.stdout, /result\s+failed/);
    assert.equal(
      readFileSync(join(ctx.home, ".config/nvim/init.lua"), "utf8"),
      "local\n",
    );
  } finally {
    ctx.cleanup();
  }
});

test("sync reports diverged independent repositories without merging", () => {
  const ctx = setup();
  try {
    git(["init", "-q", "--bare", "-b", "main", ctx.repoPath], ctx.root);
    const source = makeRepo(ctx.root, "nvim", { "init.lua": "v1\n" });
    writeConfig(ctx.home, [["nvim", source, ".config/nvim"]]);

    assert.equal(ctx.runCli(["sync"]).status, 0);
    const target = join(ctx.home, ".config/nvim");
    git(["config", "user.name", "Test"], target);
    git(["config", "user.email", "test@example.com"], target);
    writeFileSync(join(target, "init.lua"), "local commit\n");
    git(["commit", "-qam", "local"], target);
    commitFiles(source, "remote", { "init.lua": "remote\n" });

    const result = ctx.runCli(["sync"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /status\s+failed/);
    assert.match(result.stdout, /diverged from origin\/main/);
    assert.equal(
      readFileSync(join(target, "init.lua"), "utf8"),
      "local commit\n",
    );
  } finally {
    ctx.cleanup();
  }
});

test("sync reports local changes in the main repository without overwriting", () => {
  const ctx = setup();
  try {
    const source = makeRepo(ctx.root, "source", { ".zshrc": "v1\n" });
    setupMainFromSource(ctx.root, ctx.home, ctx.repoPath, source);
    commitFiles(source, "remote", { ".zshrc": "v2\n" });
    writeFileSync(join(ctx.home, ".zshrc"), "local\n");

    const result = ctx.runCli(["sync"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /status\s+failed/);
    assert.match(result.stdout, /local changes in work-tree/);
    assert.equal(readFileSync(join(ctx.home, ".zshrc"), "utf8"), "local\n");
  } finally {
    ctx.cleanup();
  }
});

test("sync fails when the main repository is missing", () => {
  const ctx = setup();
  try {
    const result = ctx.runCli(["sync"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /main dotfiles repository not found/);
    assert.match(result.stderr, /dotf init|dotf restore/);
  } finally {
    ctx.cleanup();
  }
});

test("sync skips a local-only main repository without origin remote", () => {
  const ctx = setup();
  try {
    const source = makeRepo(ctx.root, "source", { ".zshrc": "v1\n" });
    setupMainFromSource(ctx.root, ctx.home, ctx.repoPath, source);
    git(["--git-dir", ctx.repoPath, "remote", "remove", "origin"]);

    const result = ctx.runCli(["sync"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status\s+skipped/);
    assert.match(result.stdout, /no origin remote/);
  } finally {
    ctx.cleanup();
  }
});
