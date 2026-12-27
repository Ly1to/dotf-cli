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
  const root = mkdtempSync(join(tmpdir(), "dotf-exclude-test-"));
  const home = join(root, "home");
  const repoPath = join(home, ".dotfiles");
  mkdirSync(home, { recursive: true });
  const pathsFile = join(home, ".config/dotfiles/excludes/paths.txt");
  const excludeFile = join(repoPath, "info/exclude");

  const runCli = (args, options = {}) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      input: options.input ?? "",
      cwd: options.cwd ?? home,
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        DOTFILES_REPO: repoPath,
        GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });

  const init = runCli(["init"]);
  assert.equal(init.status, 0, init.stderr);

  const git = (args) =>
    spawnSync("git", ["--git-dir", repoPath, "--work-tree", home, ...args], {
      encoding: "utf8",
      cwd: home,
    });

  return {
    root,
    home,
    repoPath,
    pathsFile,
    excludeFile,
    runCli,
    git,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("dotf exclude writes paths.txt and syncs info/exclude", () => {
  const ctx = setup();
  try {
    mkdirSync(join(ctx.home, ".config/nvim"), { recursive: true });
    mkdirSync(join(ctx.home, ".ssh"), { recursive: true });
    writeFileSync(join(ctx.home, ".zsh_history"), "hist\n");

    const result = ctx.runCli([
      "exclude",
      ".config/nvim",
      ".ssh",
      ".zsh_history",
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      excluded/);
    assert.match(result.stdout, /added       \.config\/nvim, \.ssh, \.zsh_history/);

    const paths = readFileSync(ctx.pathsFile, "utf8");
    assert.match(paths, /^\.config\/nvim$/m);
    assert.match(paths, /^\.ssh$/m);
    assert.match(paths, /^\.zsh_history$/m);

    const exclude = readFileSync(ctx.excludeFile, "utf8");
    assert.match(exclude, /^\/\.config\/nvim\/$/m);
    assert.match(exclude, /^\/\.ssh\/$/m);
    assert.match(exclude, /^\/\.zsh_history$/m);

    const again = ctx.runCli(["exclude", ".config/nvim"]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /status      already-excluded/);
    assert.equal(
      readFileSync(ctx.pathsFile, "utf8").match(/^\.config\/nvim$/gm).length,
      1,
    );
  } finally {
    ctx.cleanup();
  }
});

test("dotf exclude rejects reserved declaration paths and paths outside HOME", () => {
  const ctx = setup();
  try {
    for (const path of [".config/dotfiles", ".config/dotfiles/repos", ".config", "../outside"]) {
      const result = ctx.runCli(["exclude", path]);
      assert.equal(result.status, 1, `expected failure for ${path}`);
      assert.match(result.stderr, /dotf:/);
    }
    assert.equal(existsSync(ctx.pathsFile), false);
  } finally {
    ctx.cleanup();
  }
});

test("dotf exclude warns when path is already tracked", () => {
  const ctx = setup();
  try {
    writeFileSync(join(ctx.home, ".zshrc"), "# zsh\n");
    const add = ctx.runCli(["add", ".zshrc"]);
    assert.equal(add.status, 0, add.stderr);

    const result = ctx.runCli(["exclude", ".zshrc"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /warning: path is already tracked/);
    assert.match(readFileSync(ctx.pathsFile, "utf8"), /^\.zshrc$/m);
  } finally {
    ctx.cleanup();
  }
});

test("dotf add refuses paths in excludes/paths.txt even with -f", () => {
  const ctx = setup();
  try {
    mkdirSync(dirname(ctx.pathsFile), { recursive: true });
    writeFileSync(ctx.pathsFile, "# comment\n.config/nvim\n");
    mkdirSync(join(ctx.home, ".config/nvim"), { recursive: true });
    writeFileSync(join(ctx.home, ".config/nvim/init.lua"), "-- init\n");
    writeFileSync(join(ctx.home, ".zshrc"), "# zsh\n");

    const normal = ctx.runCli(["add", ".config/nvim/init.lua"]);
    assert.equal(normal.status, 1);
    assert.match(normal.stderr, /excluded by excludes\/\*\.txt: \.config\/nvim/);

    const forced = ctx.runCli(["add", "-f", ".config/nvim/init.lua"]);
    assert.equal(forced.status, 1);
    assert.match(forced.stderr, /excluded by excludes\/\*\.txt: \.config\/nvim/);

    assert.equal(ctx.git(["ls-files"]).stdout.trim(), "");

    const good = ctx.runCli(["add", ".zshrc"]);
    assert.equal(good.status, 0, good.stderr);
    assert.equal(ctx.git(["ls-files"]).stdout.trim(), ".zshrc");
  } finally {
    ctx.cleanup();
  }
});

test("dotf exclude reads multiple txt manifests and supports --file", () => {
  const ctx = setup();
  try {
    const excludesDir = dirname(ctx.pathsFile);
    mkdirSync(excludesDir, { recursive: true });
    writeFileSync(ctx.pathsFile, "# main\n.ssh\n");
    const localFile = join(excludesDir, "local.txt");
    writeFileSync(localFile, "# local\n.config/secret\n");
    writeFileSync(join(excludesDir, ".hidden.txt"), ".hidden\n");
    writeFileSync(join(excludesDir, "notes.md"), ".notes\n");
    mkdirSync(join(excludesDir, "nested"), { recursive: true });
    writeFileSync(join(excludesDir, "nested/nested.txt"), ".nested\n");

    mkdirSync(join(ctx.home, ".config/extra"), { recursive: true });
    mkdirSync(join(ctx.home, ".config/secret"), { recursive: true });
    mkdirSync(join(ctx.home, ".ssh"), { recursive: true });

    const add = ctx.runCli([
      "exclude",
      "--file",
      "local.txt",
      ".config/extra",
    ]);
    assert.equal(add.status, 0, add.stderr);
    assert.match(add.stdout, /local\.txt/);
    assert.match(readFileSync(localFile, "utf8"), /^\.config\/secret$/m);
    assert.match(readFileSync(localFile, "utf8"), /^\.config\/extra$/m);
    assert.doesNotMatch(readFileSync(ctx.pathsFile, "utf8"), /extra/);

    const exclude = readFileSync(ctx.excludeFile, "utf8");
    assert.match(exclude, /^\/\.ssh\/$/m);
    assert.match(exclude, /^\/\.config\/secret\/$/m);
    assert.match(exclude, /^\/\.config\/extra\/$/m);
    assert.doesNotMatch(exclude, /\.hidden/);
    assert.doesNotMatch(exclude, /\.notes/);
    assert.doesNotMatch(exclude, /\.nested/);

    const duplicate = ctx.runCli(["exclude", ".config/secret"]);
    assert.equal(duplicate.status, 0, duplicate.stderr);
    assert.match(duplicate.stdout, /status      already-excluded/);
    assert.doesNotMatch(readFileSync(ctx.pathsFile, "utf8"), /secret/);

    writeFileSync(join(ctx.home, ".config/secret/file.txt"), "secret\n");
    const guard = ctx.runCli(["add", ".config/secret/file.txt"]);
    assert.equal(guard.status, 1);
    assert.match(guard.stderr, /excluded by excludes\/\*\.txt: \.config\/secret/);

    for (const bad of ["../evil.txt", ".hidden.txt", "bad.md", "sub/x.txt"]) {
      const invalid = ctx.runCli(["exclude", "--file", bad, ".config/extra"]);
      assert.equal(invalid.status, 1, `expected failure for ${bad}`);
      assert.match(invalid.stderr, /invalid exclude file name/);
    }
  } finally {
    ctx.cleanup();
  }
});

test("dotf add refuses paths ignored only by info/exclude", () => {
  const ctx = setup();
  try {
    writeFileSync(
      ctx.excludeFile,
      `${readFileSync(ctx.excludeFile, "utf8")}/.ignored\n`,
    );
    writeFileSync(join(ctx.home, ".ignored"), "ignored\n");

    const result = ctx.runCli(["add", "-f", ".ignored"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /excluded by git exclude rules/);
    assert.match(result.stderr, /\/\.ignored/);
    assert.equal(ctx.git(["ls-files"]).stdout.trim(), "");
  } finally {
    ctx.cleanup();
  }
});

test("dotf exclude refuses when main repository is missing", () => {
  const root = mkdtempSync(join(tmpdir(), "dotf-exclude-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  try {
    const result = spawnSync(process.execPath, [CLI, "exclude", ".ssh"], {
      encoding: "utf8",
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
