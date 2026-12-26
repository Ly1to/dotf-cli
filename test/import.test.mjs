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
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));

import {
  appendRepoEntry,
  configPath,
  parseConfig,
  readConfig,
} from "../dist/config.js";
import { resolveDotfEnv, resolveTargetPath } from "../dist/env.js";
import {
  ImportError,
  importIndependentRepo,
} from "../dist/import-repo.js";
import { githubRepoIdentity } from "../dist/repo-url.js";

const URL = "git@github.com:Ly1to/lazy.nvim-config.git";

function tempHome() {
  const root = mkdtempSync(join(tmpdir(), "dotf-import-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return { root, home, env: resolveDotfEnv({ DOTFILES_HOME: home }, home) };
}

function fakeGit(options = {}) {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    if (args[0] === "clone") {
      const dest = args[args.length - 1];
      if (options.failClone) {
        return { status: 128, stdout: "", stderr: "fatal: clone failed\n" };
      }
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, ".git"), "gitdir: fake\n");
      writeFileSync(join(dest, "init.lua"), "-- imported\n");
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "-C" && args[2] === "remote" && args[3] === "get-url") {
      return {
        status: 0,
        stdout: options.existingRemote ?? URL,
        stderr: "",
      };
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  runner.calls = calls;
  return runner;
}

function fakePrompt(answers) {
  const questions = [];
  return {
    questions,
    async question(text) {
      questions.push(text);
      return answers.length > 0 ? answers.shift() : null;
    },
  };
}

test("parseConfig ignores comments and validates rows", () => {
  const entries = parseConfig(
    "# name\turl\tpath\n\nnvim\t" + URL + "\t.config/nvim\n",
  );
  assert.deepEqual(entries, [
    { name: "nvim", url: URL, path: ".config/nvim" },
  ]);
  assert.throws(() => parseConfig("bad\trow\n"), /expected 3 tab-separated/);
});

test("githubRepoIdentity normalizes SSH and HTTPS URLs", () => {
  assert.equal(githubRepoIdentity(URL), "github.com/ly1to/lazy.nvim-config");
  assert.equal(
    githubRepoIdentity("https://github.com/Ly1to/lazy.nvim-config.git"),
    "github.com/ly1to/lazy.nvim-config",
  );
  assert.equal(
    githubRepoIdentity("ssh://git@github.com/Ly1to/lazy.nvim-config.git"),
    "github.com/ly1to/lazy.nvim-config",
  );
});

test("resolveTargetPath accepts HOME-relative and tilde paths", () => {
  const { env } = tempHome();
  assert.equal(resolveTargetPath(env, ".config/nvim").relative, ".config/nvim");
  assert.equal(resolveTargetPath(env, "~/.config/nvim").relative, ".config/nvim");
  assert.throws(() => resolveTargetPath(env, "../outside"), /inside/);
  assert.throws(() => resolveTargetPath(env, "~"), /\$HOME/);
});

test("import clones to --path when config.tsv has no match", async () => {
  const { root, home, env } = tempHome();
  try {
    const run = fakeGit();
    const prompt = fakePrompt([]);
    const result = await importIndependentRepo(
      env,
      URL,
      { path: ".config/nvim" },
      { prompt, run },
    );

    assert.equal(result.state, "imported");
    assert.equal(result.relativePath, ".config/nvim");
    assert.equal(result.registration, "skipped");
    assert.equal(readFileSync(join(home, ".config/nvim/init.lua"), "utf8"), "-- imported\n");
    assert.equal(run.calls.filter((args) => args[0] === "clone").length, 1);
    assert.ok(existsSync(configPath(home)) === false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("import uses path from config.tsv and rejects conflicting --path", async () => {
  const { root, home, env } = tempHome();
  try {
    appendRepoEntry(home, { name: "nvim", url: URL, path: ".config/nvim" });
    const run = fakeGit();

    const result = await importIndependentRepo(
      env,
      URL,
      {},
      { prompt: fakePrompt([]), run },
    );
    assert.equal(result.state, "imported");
    assert.equal(result.registration, "existing");
    assert.ok(existsSync(join(home, ".config/nvim/init.lua")));

    const run2 = fakeGit();
    await assert.rejects(
      () =>
        importIndependentRepo(
          env,
          URL,
          { path: ".config/other" },
          { prompt: fakePrompt([]), run: run2 },
        ),
      /conflicts with config\.tsv path/,
    );
    assert.equal(run2.calls.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("existing conflicting target is left untouched when prompt declines", async () => {
  const { root, home, env } = tempHome();
  try {
    const target = join(home, ".config/nvim");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "old.txt"), "old\n");

    const run = fakeGit();
    const prompt = fakePrompt([]);
    const result = await importIndependentRepo(
      env,
      URL,
      { path: ".config/nvim" },
      { prompt, run },
    );

    assert.equal(result.state, "cancelled");
    assert.equal(readFileSync(join(target, "old.txt"), "utf8"), "old\n");
    assert.equal(run.calls.length, 0);
    assert.match(prompt.questions[0], /\[y\/N\]/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("existing conflicting target is backed up after y confirmation", async () => {
  const { root, home, env } = tempHome();
  try {
    const target = join(home, ".config/nvim");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "old.txt"), "old\n");

    const run = fakeGit();
    const prompt = fakePrompt(["y"]);
    const result = await importIndependentRepo(
      env,
      URL,
      { path: ".config/nvim" },
      { prompt, run, now: () => new Date(2025, 11, 26, 23, 45, 0) },
    );

    assert.equal(result.state, "imported");
    assert.ok(result.backupPath);
    assert.equal(readFileSync(join(result.backupPath, "old.txt"), "utf8"), "old\n");
    assert.equal(
      readFileSync(join(target, "init.lua"), "utf8"),
      "-- imported\n",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("empty existing directory can be replaced without prompt", async () => {
  const { root, home, env } = tempHome();
  try {
    mkdirSync(join(home, ".config/nvim"), { recursive: true });
    const run = fakeGit();
    const prompt = fakePrompt([]);
    const result = await importIndependentRepo(
      env,
      URL,
      { path: ".config/nvim" },
      { prompt, run },
    );

    assert.equal(result.state, "imported");
    assert.equal(prompt.questions.length, 1); // only config.tsv registration prompt
    assert.ok(existsSync(join(home, ".config/nvim/init.lua")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("same repository at target is detected as already imported", async () => {
  const { root, home, env } = tempHome();
  try {
    const target = join(home, ".config/nvim");
    mkdirSync(join(target, ".git"), { recursive: true });
    const run = fakeGit({ existingRemote: URL });
    const result = await importIndependentRepo(
      env,
      URL,
      { path: ".config/nvim" },
      { prompt: fakePrompt([]), run },
    );

    assert.equal(result.state, "already-imported");
    assert.equal(run.calls.filter((args) => args[0] === "clone").length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("import asks to register in config.tsv and writes entry", async () => {
  const { root, home, env } = tempHome();
  try {
    const run = fakeGit();
    const prompt = fakePrompt(["y", "nvim"]);
    const result = await importIndependentRepo(
      env,
      URL,
      { path: ".config/nvim" },
      { prompt, run },
    );

    assert.equal(result.registration, "added");
    const entries = readConfig(home);
    assert.deepEqual(entries, [
      { name: "nvim", url: URL, path: ".config/nvim" },
    ]);
    const raw = readFileSync(configPath(home), "utf8");
    assert.match(raw, /nvim\tgit@github\.com:Ly1to\/lazy\.nvim-config\.git\t\.config\/nvim/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("clone failure leaves existing target untouched", async () => {
  const { root, home, env } = tempHome();
  try {
    const target = join(home, ".config/nvim");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "old.txt"), "old\n");

    const run = fakeGit({ failClone: true });
    const prompt = fakePrompt(["y"]);
    await assert.rejects(
      () =>
        importIndependentRepo(
          env,
          URL,
          { path: ".config/nvim" },
          { prompt, run },
        ),
      /Failed to clone/,
    );

    assert.equal(readFileSync(join(target, "old.txt"), "utf8"), "old\n");
    assert.equal(existsSync(env.backupRoot), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reserved target paths are rejected", async () => {
  const { root, env } = tempHome();
  try {
    await assert.rejects(
      () =>
        importIndependentRepo(
          env,
          URL,
          { path: ".dotfiles" },
          { prompt: fakePrompt([]), run: fakeGit() },
        ),
      /reserved/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("import requires a target path when not in config.tsv and non-interactive", async () => {
  const { root, env } = tempHome();
  try {
    await assert.rejects(
      () =>
        importIndependentRepo(
          env,
          URL,
          {},
          { prompt: fakePrompt([]), run: fakeGit() },
        ),
      /no target path provided/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeFakeGitBin(root) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const script = join(bin, "git");
  writeFileSync(
    script,
    `#!/bin/sh
if [ "$1" = "clone" ]; then
  for last; do :; done
  mkdir -p "$last"
  printf 'gitdir: fake\\n' > "$last/.git"
  printf 'imported\\n' > "$last/init.lua"
  exit 0
fi
exit 1
`,
  );
  chmodSync(script, 0o755);
  return bin;
}

test("CLI import clones with --path and reports imported", () => {
  const { root, home } = tempHome();
  try {
    const bin = makeFakeGitBin(root);
    const result = spawnSync(
      process.execPath,
      [CLI, "import", URL, "--path", ".config/nvim"],
      {
        encoding: "utf8",
        input: "",
        env: {
          ...process.env,
          HOME: home,
          DOTFILES_HOME: home,
          PATH: `${bin}:${process.env.PATH}`,
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      imported/);
    assert.match(result.stdout, /registered  skipped/);
    assert.equal(readFileSync(join(home, ".config/nvim/init.lua"), "utf8"), "imported\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI import declines conflict backup by default", () => {
  const { root, home } = tempHome();
  try {
    const bin = makeFakeGitBin(root);
    const target = join(home, ".config/nvim");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "old.txt"), "old\n");

    const result = spawnSync(
      process.execPath,
      [CLI, "import", URL, "--path", ".config/nvim"],
      {
        encoding: "utf8",
        input: "\n",
        env: {
          ...process.env,
          HOME: home,
          DOTFILES_HOME: home,
          PATH: `${bin}:${process.env.PATH}`,
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      cancelled/);
    assert.match(result.stderr, /\[y\/N\]/);
    assert.equal(readFileSync(join(target, "old.txt"), "utf8"), "old\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
