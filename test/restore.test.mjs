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
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { resolveDotfEnv } from "../dist/env.js";
import { restoreMainRepo, RestoreError } from "../dist/restore-main.js";
import {
  discoverOptionalPackageFiles,
  selectOptionalPackageFiles,
} from "../dist/restore-deps.js";

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));
const MAIN_URL = "git@github.com:Ly1to/Ly1to-dotfiles.git";

function tempHome() {
  const root = mkdtempSync(join(tmpdir(), "dotf-restore-test-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return { root, home, env: resolveDotfEnv({ DOTFILES_HOME: home }, home) };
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

function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

function makeSourceRepo(root, files = {}) {
  const source = join(root, "source");
  mkdirSync(source, { recursive: true });
  git(["init", "-q", "-b", "main"], source);
  git(["config", "user.name", "Test"], source);
  git(["config", "user.email", "test@example.com"], source);

  for (const [relative, content] of Object.entries(files)) {
    const path = join(source, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  if (Object.keys(files).length > 0) {
    git(["add", "-A"], source);
    git(["commit", "-qm", "init"], source);
  }
  return source;
}

function makeEmptyBareRepo(root) {
  const source = join(root, "empty.git");
  mkdirSync(source, { recursive: true });
  git(["init", "-q", "--bare", "-b", "main"], source);
  return source;
}

async function withRewrite(root, source, fn) {
  const configPath = join(root, "gitconfig");
  writeFileSync(
    configPath,
    `[url "${source}"]\n\tinsteadOf = ${MAIN_URL}\n`,
    "utf8",
  );
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = configPath;
  try {
    return await fn();
  } finally {
    if (previous === undefined) {
      delete process.env.GIT_CONFIG_GLOBAL;
    } else {
      process.env.GIT_CONFIG_GLOBAL = previous;
    }
  }
}

function stdout(result) {
  return result.stdout.trim();
}

test("restore imports a fresh main repository and checks out files", async () => {
  const { root, home, env } = tempHome();
  try {
    const source = makeSourceRepo(root, {
      ".zshrc": "new zsh\n",
      ".config/yazi/yazi.toml": "yazi\n",
      ".config/dotfiles/excludes/paths.txt": ".config/secret\n",
    });

    const result = await withRewrite(root, source, () =>
      restoreMainRepo(env, MAIN_URL, {
        prompt: fakePrompt([]),
        now: () => new Date(2025, 11, 26, 23, 45, 0),
      }),
    );

    assert.equal(result.state, "imported");
    assert.equal(result.branch, "main");
    assert.equal(result.files, 3);
    assert.equal(result.backupPath, null);
    assert.equal(readFileSync(join(home, ".zshrc"), "utf8"), "new zsh\n");
    assert.equal(
      readFileSync(join(home, ".config/yazi/yazi.toml"), "utf8"),
      "yazi\n",
    );
    assert.equal(existsSync(join(home, ".dotfiles")), true);
    assert.equal(
      stdout(
        spawnSync(
          "git",
          ["--git-dir", env.repoPath, "config", "--local", "status.showUntrackedFiles"],
          { encoding: "utf8" },
        ),
      ),
      "no",
    );
    const exclude = readFileSync(join(env.repoPath, "info/exclude"), "utf8");
    assert.match(exclude, /\/\.dotfiles\//);
    assert.match(exclude, /\/\.dotfiles-backup\//);
    assert.match(exclude, /^\/\.gitconfig$/m);
    assert.match(exclude, /^\/\.config\/secret$/m);
    assert.deepEqual(
      readdirSync(home).filter((name) => name.startsWith(".dotf-restore-")),
      [],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore declines conflicting files by default without modifying anything", async () => {
  const { root, home, env } = tempHome();
  try {
    const source = makeSourceRepo(root, { ".zshrc": "new zsh\n" });
    writeFileSync(join(home, ".zshrc"), "old zsh\n");

    const prompt = fakePrompt([]);
    const result = await withRewrite(root, source, () =>
      restoreMainRepo(env, MAIN_URL, { prompt }),
    );

    assert.equal(result.state, "cancelled");
    assert.equal(readFileSync(join(home, ".zshrc"), "utf8"), "old zsh\n");
    assert.equal(existsSync(env.repoPath), false);
    assert.equal(existsSync(env.backupRoot), false);
    assert.match(prompt.questions[0], /Conflicting files/);
    assert.match(prompt.questions[0], /\[y\/N\]/);
    assert.deepEqual(
      readdirSync(home).filter((name) => name.startsWith(".dotf-restore-")),
      [],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore backs up conflicting files after y confirmation", async () => {
  const { root, home, env } = tempHome();
  try {
    const source = makeSourceRepo(root, {
      ".zshrc": "new zsh\n",
      ".gitconfig": "new gitconfig\n",
    });
    writeFileSync(join(home, ".zshrc"), "old zsh\n");
    writeFileSync(join(home, ".gitconfig"), "old gitconfig\n");

    const result = await withRewrite(root, source, () =>
      restoreMainRepo(env, MAIN_URL, {
        prompt: fakePrompt(["y"]),
        now: () => new Date(2025, 11, 26, 23, 45, 0),
      }),
    );

    assert.equal(result.state, "imported");
    assert.ok(result.backupPath);
    assert.equal(readFileSync(join(result.backupPath, ".zshrc"), "utf8"), "old zsh\n");
    assert.equal(
      readFileSync(join(result.backupPath, ".gitconfig"), "utf8"),
      "old gitconfig\n",
    );
    assert.equal(readFileSync(join(home, ".zshrc"), "utf8"), "new zsh\n");
    assert.equal(readFileSync(join(home, ".gitconfig"), "utf8"), "new gitconfig\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore detects an already imported main repository", async () => {
  const { root, home, env } = tempHome();
  try {
    const source = makeSourceRepo(root, { ".zshrc": "new zsh\n" });
    git(["clone", "-q", "--bare", source, env.repoPath]);
    git(
      ["--git-dir", env.repoPath, "remote", "set-url", "origin", MAIN_URL],
    );

    const result = await restoreMainRepo(env, MAIN_URL, {
      prompt: fakePrompt([]),
    });

    assert.equal(result.state, "already-imported");
    assert.equal(result.branch, "main");
    assert.equal(result.files, 1);
    assert.equal(existsSync(join(home, ".zshrc")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore refuses to overwrite an existing non-matching repository path", async () => {
  const { root, home, env } = tempHome();
  try {
    mkdirSync(env.repoPath, { recursive: true });
    writeFileSync(join(env.repoPath, "something"), "keep\n");

    await assert.rejects(
      () =>
        restoreMainRepo(env, MAIN_URL, {
          prompt: fakePrompt([]),
        }),
      (error) =>
        error instanceof RestoreError && /already exists/.test(error.message),
    );
    assert.equal(readFileSync(join(env.repoPath, "something"), "utf8"), "keep\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore handles an empty remote repository", async () => {
  const { root, home, env } = tempHome();
  try {
    const source = makeEmptyBareRepo(root);
    const result = await withRewrite(root, source, () =>
      restoreMainRepo(env, MAIN_URL, {
        prompt: fakePrompt([]),
      }),
    );

    assert.equal(result.state, "imported");
    assert.equal(result.files, 0);
    assert.equal(result.branch, "main");
    assert.equal(existsSync(env.repoPath), true);
    assert.equal(existsSync(join(home, ".zshrc")), false);
    const exclude = readFileSync(join(env.repoPath, "info/exclude"), "utf8");
    assert.match(exclude, /\/\.dotfiles\//);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI restore imports main repository", () => {
  const { root, home } = tempHome();
  try {
    const source = makeSourceRepo(root, { ".zshrc": "cli zsh\n" });
    const configPath = join(root, "gitconfig");
    writeFileSync(
      configPath,
      `[url "${source}"]\n\tinsteadOf = ${MAIN_URL}\n`,
      "utf8",
    );

    const result = spawnSync(process.execPath, [CLI, "restore", MAIN_URL], {
      encoding: "utf8",
      input: "",
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        GIT_CONFIG_GLOBAL: configPath,
      },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      imported/);
    assert.match(result.stdout, /branch      main/);
    assert.match(result.stdout, /files       1/);
    assert.match(result.stdout, /user        not configured \(run: dotf user <name> <email>\)/);
    assert.match(result.stdout, /deps        skipped \(base\.txt not found\)/);
    assert.equal(readFileSync(join(home, ".zshrc"), "utf8"), "cli zsh\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeFakePacman(root) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const script = join(bin, "pacman");
  writeFileSync(
    script,
    `#!/bin/sh
if [ "$1" = "-Qq" ]; then
  printf 'zsh\\n'
  exit 0
fi
exit 1
`,
  );
  chmodSync(script, 0o755);
  return bin;
}

test("CLI restore runs deps when base.txt exists", () => {
  const { root, home } = tempHome();
  try {
    const source = makeSourceRepo(root, {
      ".zshrc": "cli zsh\n",
      ".config/dotfiles/packages/base.txt": "zsh\n",
    });
    const configPath = join(root, "gitconfig");
    writeFileSync(
      configPath,
      `[url "${source}"]\n\tinsteadOf = ${MAIN_URL}\n`,
      "utf8",
    );
    const bin = makeFakePacman(root);

    const result = spawnSync(process.execPath, [CLI, "restore", MAIN_URL], {
      encoding: "utf8",
      input: "",
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        GIT_CONFIG_GLOBAL: configPath,
        PATH: `${bin}:${process.env.PATH}`,
      },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      imported/);
    assert.match(result.stdout, /total       1/);
    assert.match(result.stdout, /status      up-to-date/);
    assert.equal(
      readFileSync(join(home, ".config/dotfiles/packages/base.txt"), "utf8"),
      "zsh\n",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI restore --no-deps skips dependency installation", () => {
  const { root, home } = tempHome();
  try {
    const source = makeSourceRepo(root, {
      ".zshrc": "cli zsh\n",
      ".config/dotfiles/packages/base.txt": "zsh\n",
      ".config/dotfiles/packages/dev.txt": "fzf\n",
    });
    const configPath = join(root, "gitconfig");
    writeFileSync(
      configPath,
      `[url "${source}"]\n\tinsteadOf = ${MAIN_URL}\n`,
      "utf8",
    );

    const result = spawnSync(
      process.execPath,
      [CLI, "restore", MAIN_URL, "--no-deps"],
      {
        encoding: "utf8",
        input: "",
        env: {
          ...process.env,
          HOME: home,
          DOTFILES_HOME: home,
          GIT_CONFIG_GLOBAL: configPath,
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      imported/);
    assert.doesNotMatch(result.stdout, /up-to-date/);
    assert.doesNotMatch(result.stdout, /deps        skipped/);
    assert.doesNotMatch(result.stdout, /optional/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI restore installs base.txt and skips optional txt files when non-interactive", () => {
  const { root, home } = tempHome();
  try {
    const source = makeSourceRepo(root, {
      ".zshrc": "cli zsh\n",
      ".config/dotfiles/packages/base.txt": "zsh\n",
      ".config/dotfiles/packages/dev.txt": "fzf\n",
    });
    const configPath = join(root, "gitconfig");
    writeFileSync(
      configPath,
      `[url "${source}"]\n\tinsteadOf = ${MAIN_URL}\n`,
      "utf8",
    );
    const bin = makeFakePacman(root);

    const result = spawnSync(process.execPath, [CLI, "restore", MAIN_URL], {
      encoding: "utf8",
      input: "",
      env: {
        ...process.env,
        HOME: home,
        DOTFILES_HOME: home,
        GIT_CONFIG_GLOBAL: configPath,
        PATH: `${bin}:${process.env.PATH}`,
      },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /base\.txt/);
    assert.match(result.stdout, /status      up-to-date/);
    assert.match(result.stdout, /optional    1 package file\(s\) found/);
    assert.match(result.stdout, /dev\.txt/);
    assert.match(result.stdout, /optional    skipped \(non-interactive\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("optional package file discovery and selection", async () => {
  const { root, home } = tempHome();
  try {
    const dir = join(home, ".config/dotfiles/packages");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "base.txt"), "zsh\n");
    writeFileSync(join(dir, "dev.txt"), "fzf\nripgrep\n");
    writeFileSync(join(dir, "gui.txt"), "kitty\n");
    writeFileSync(join(dir, "empty.txt"), "# nothing\n");
    writeFileSync(join(dir, "bad.txt"), "--needed\n");
    writeFileSync(join(dir, "ignored.tsv"), "x\n");
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "sub/nested.txt"), "nested\n");

    const infos = discoverOptionalPackageFiles(home);
    assert.deepEqual(
      infos.map((info) => info.name),
      ["bad.txt", "dev.txt", "empty.txt", "gui.txt"],
    );
    assert.match(infos[0].error ?? "", /invalid package name/);
    assert.deepEqual(infos[1].packages, ["fzf", "ripgrep"]);
    assert.deepEqual(infos[2].packages, []);

    const questions = [];
    const outputs = [];
    const selected = await selectOptionalPackageFiles(infos, {
      prompt: {
        async question(text) {
          questions.push(text);
          return questions.length === 1 ? "y" : null;
        },
      },
      interactive: true,
      out: (text) => outputs.push(text),
    });
    assert.equal(selected.length, 1);
    assert.match(selected[0], /dev\.txt$/);
    assert.equal(questions.length, 2);
    assert.match(questions[0], /dev\.txt/);
    assert.match(questions[1], /gui\.txt/);
    assert.match(outputs.join(""), /bad\.txt  skipped/);
    assert.match(outputs.join(""), /empty\.txt  skipped/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
