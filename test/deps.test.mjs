import assert from "node:assert/strict";
import test from "node:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  DepsError,
  installDeps,
  installDepsFiles,
  parsePackageFile,
  resolvePackageFile,
} from "../dist/deps.js";

const CLI = fileURLToPath(new globalThis.URL("../dist/cli.js", import.meta.url));

function tempDir() {
  const root = mkdtempSync(join(tmpdir(), "dotf-deps-test-"));
  return {
    root,
    pkgFile(name, content) {
      const file = join(root, name);
      writeFileSync(file, content, "utf8");
      return file;
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function fakeCapture(installed, options = {}) {
  const calls = [];
  const run = (command, args) => {
    calls.push({ command, args });
    if (options.error) {
      return { status: null, stdout: "", stderr: "", error: options.error };
    }
    return {
      status: 0,
      stdout: installed.join("\n") + (installed.length ? "\n" : ""),
      stderr: "",
    };
  };
  run.calls = calls;
  return run;
}

function fakeInteractive(status = 0) {
  const calls = [];
  const run = (command, args) => {
    calls.push({ command, args });
    return { status, stdout: "", stderr: "" };
  };
  run.calls = calls;
  return run;
}

test("parsePackageFile supports comments, blank lines, dedupe", () => {
  const packages = parsePackageFile(
    [
      "# zsh deps",
      "",
      "zsh",
      "git # inline comment",
      "  fzf  ",
      "zsh",
    ].join("\n"),
  );
  assert.deepEqual(packages, ["zsh", "git", "fzf"]);
});

test("parsePackageFile rejects invalid package names", () => {
  assert.throws(() => parsePackageFile("--needed\n"), /invalid package name/);
  assert.throws(() => parsePackageFile("two words\n"), /one package name per line/);
  assert.throws(() => parsePackageFile("bad;rm\n"), /invalid package name/);
});

test("resolvePackageFile expands tilde and resolves relative paths", () => {
  assert.equal(resolvePackageFile("~/packages.txt", "/home/test"), "/home/test/packages.txt");
  assert.equal(resolvePackageFile("/tmp/packages.txt", "/home/test"), "/tmp/packages.txt");
  assert.equal(resolvePackageFile("packages.txt", "/home/test"), resolveCwd("packages.txt"));
});

function resolveCwd(name) {
  return join(process.cwd(), name);
}

test("installDepsFiles merges packages across files and deduplicates", () => {
  const dir = tempDir();
  try {
    const one = dir.pkgFile("one.txt", "zsh\nfzf\n");
    const two = dir.pkgFile("two.txt", "fzf\nyazi\n");
    const capture = fakeCapture(["zsh"]);
    const interactive = fakeInteractive(0);
    const result = installDepsFiles(
      [one, two],
      { dryRun: true },
      { capture, interactive, isRoot: () => false },
    );

    assert.deepEqual(result.packages, ["zsh", "fzf", "yazi"]);
    assert.deepEqual(result.missing, ["fzf", "yazi"]);
    assert.equal(result.status, "dry-run");
    assert.equal(result.files.length, 2);
    assert.equal(interactive.calls.length, 0);
  } finally {
    dir.cleanup();
  }
});

test("installDeps reports up-to-date when all packages installed", () => {
  const dir = tempDir();
  try {
    const file = dir.pkgFile("packages.txt", "zsh\ngit\n");
    const capture = fakeCapture(["zsh", "git", "vim"]);
    const interactive = fakeInteractive();
    const result = installDeps(
      file,
      {},
      { capture, interactive, isRoot: () => false },
    );

    assert.equal(result.status, "up-to-date");
    assert.equal(result.exitCode, 0);
    assert.equal(result.installedCount, 2);
    assert.deepEqual(result.missing, []);
    assert.equal(interactive.calls.length, 0);
    assert.deepEqual(capture.calls, [{ command: "pacman", args: ["-Qq"] }]);
  } finally {
    dir.cleanup();
  }
});

test("installDeps dry-run prints sudo pacman command for missing packages", () => {
  const dir = tempDir();
  try {
    const file = dir.pkgFile("packages.txt", "zsh\nfzf\nyazi\n");
    const capture = fakeCapture(["zsh"]);
    const interactive = fakeInteractive();
    const result = installDeps(
      file,
      { dryRun: true },
      { capture, interactive, isRoot: () => false },
    );

    assert.equal(result.status, "dry-run");
    assert.equal(result.exitCode, 0);
    assert.equal(result.installedCount, 1);
    assert.deepEqual(result.missing, ["fzf", "yazi"]);
    assert.deepEqual(result.command, [
      "sudo",
      "pacman",
      "-S",
      "--needed",
      "fzf",
      "yazi",
    ]);
    assert.equal(interactive.calls.length, 0);
  } finally {
    dir.cleanup();
  }
});

test("installDeps calls pacman directly when root and reports installed", () => {
  const dir = tempDir();
  try {
    const file = dir.pkgFile("packages.txt", "fzf\n");
    const capture = fakeCapture([]);
    const interactive = fakeInteractive(0);
    const result = installDeps(
      file,
      {},
      { capture, interactive, isRoot: () => true },
    );

    assert.equal(result.status, "installed");
    assert.equal(result.exitCode, 0);
    assert.deepEqual(interactive.calls, [
      { command: "pacman", args: ["-S", "--needed", "fzf"] },
    ]);
  } finally {
    dir.cleanup();
  }
});

test("installDeps propagates pacman failure", () => {
  const dir = tempDir();
  try {
    const file = dir.pkgFile("packages.txt", "fzf\n");
    const result = installDeps(
      file,
      {},
      {
        capture: fakeCapture([]),
        interactive: fakeInteractive(7),
        isRoot: () => false,
      },
    );

    assert.equal(result.status, "failed");
    assert.equal(result.exitCode, 7);
  } finally {
    dir.cleanup();
  }
});

test("installDeps reports unsupported system when pacman is missing", () => {
  const dir = tempDir();
  try {
    const file = dir.pkgFile("packages.txt", "zsh\n");
    const error = Object.assign(new Error("spawn pacman ENOENT"), {
      code: "ENOENT",
    });
    assert.throws(
      () =>
        installDeps(
          file,
          {},
          {
            capture: fakeCapture([], { error }),
            interactive: fakeInteractive(),
            isRoot: () => false,
          },
        ),
      (err) => err instanceof DepsError && /pacman not found/.test(err.message),
    );
  } finally {
    dir.cleanup();
  }
});

test("installDeps rejects empty and missing package files", () => {
  const dir = tempDir();
  try {
    const empty = dir.pkgFile("empty.txt", "# only comment\n");
    assert.throws(
      () =>
        installDeps(
          empty,
          {},
          { capture: fakeCapture([]), interactive: fakeInteractive() },
        ),
      /no packages found/,
    );
    assert.throws(
      () =>
        installDeps(
          join(dir.root, "missing.txt"),
          {},
          { capture: fakeCapture([]), interactive: fakeInteractive() },
        ),
      /package file not found/,
    );
  } finally {
    dir.cleanup();
  }
});

test("CLI deps --dry-run returns missing packages and command", () => {
  const dir = tempDir();
  try {
    const file = dir.pkgFile("packages.txt", "zsh\nfzf\n");
    const bin = join(dir.root, "bin");
    mkdirSync(bin, { recursive: true });
    const pacman = join(bin, "pacman");
    writeFileSync(
      pacman,
      "#!/bin/sh\nif [ \"$1\" = \"-Qq\" ]; then printf 'zsh\\n'; exit 0; fi\nexit 1\n",
    );
    chmodSync(pacman, 0o755);

    const result = spawnSync(
      process.execPath,
      [CLI, "deps", file, "--dry-run"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /status      dry-run/);
    assert.match(result.stdout, /missing     fzf/);
    assert.match(result.stdout, /command     .*pacman -S --needed fzf/);
  } finally {
    dir.cleanup();
  }
});

test("CLI deps requires a file argument", () => {
  const result = spawnSync(process.execPath, [CLI, "deps"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /deps requires a package list file/);
});
