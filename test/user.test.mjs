import assert from "node:assert/strict";
import test from "node:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));

function setup() {
  const root = mkdtempSync(join(tmpdir(), "dotf-user-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const gitconfig = join(home, ".gitconfig");

  const runCli = (args) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        DOTFILES_REPO: join(home, ".dotfiles"),
        GIT_CONFIG_GLOBAL: gitconfig,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });

  return {
    root,
    home,
    gitconfig,
    runCli,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("dotf user shows missing and configured global identity", () => {
  const ctx = setup();
  try {
    const empty = ctx.runCli(["user"]);
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /user\.name   -/);
    assert.match(empty.stdout, /user\.email  -/);
    assert.match(empty.stdout, /scope       global/);

    const set = ctx.runCli(["user", "Test User", "test@example.com"]);
    assert.equal(set.status, 0, set.stderr);
    assert.match(set.stdout, /user\.name   Test User/);
    assert.match(set.stdout, /user\.email  test@example\.com/);
    assert.match(set.stdout, /status      updated/);
    assert.equal(existsSync(ctx.gitconfig), true);
    assert.match(readFileSync(ctx.gitconfig, "utf8"), /test@example\.com/);

    const show = ctx.runCli(["user"]);
    assert.equal(show.status, 0, show.stderr);
    assert.match(show.stdout, /user\.name   Test User/);
    assert.match(show.stdout, /user\.email  test@example\.com/);
  } finally {
    ctx.cleanup();
  }
});

test("dotf user replaces existing global values", () => {
  const ctx = setup();
  try {
    assert.equal(ctx.runCli(["user", "First", "first@example.com"]).status, 0);
    const updated = ctx.runCli(["user", "Second", "second@example.com"]);
    assert.equal(updated.status, 0, updated.stderr);
    assert.match(updated.stdout, /user\.name   Second/);
    assert.match(updated.stdout, /user\.email  second@example\.com/);

    const verify = spawnSync("git", ["config", "--global", "--get", "user.name"], {
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: ctx.home,
        GIT_CONFIG_GLOBAL: ctx.gitconfig,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });
    assert.equal(verify.status, 0, verify.stderr);
    assert.equal(verify.stdout.trim(), "Second");
  } finally {
    ctx.cleanup();
  }
});

test("dotf user validates argument count and empty values", () => {
  const ctx = setup();
  try {
    const count = ctx.runCli(["user", "only-name"]);
    assert.equal(count.status, 2);
    assert.match(count.stderr, /either no arguments or <name> <email>/);

    const empty = ctx.runCli(["user", " ", "test@example.com"]);
    assert.equal(empty.status, 1);
    assert.match(empty.stderr, /git name must not be empty/);
  } finally {
    ctx.cleanup();
  }
});
