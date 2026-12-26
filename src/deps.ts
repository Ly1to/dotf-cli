import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import {
  basePackagesPath,
  dotfilesDirForHome,
  packagesDirForHome,
} from "./layout.js";
import {
  runCaptureCommand,
  runInteractiveCommand,
  type CaptureRunner,
  type InteractiveRunner,
} from "./command.js";

export interface DepsOptions {
  dryRun?: boolean;
}

export interface DepsDeps {
  capture?: CaptureRunner;
  interactive?: InteractiveRunner;
  isRoot?: () => boolean;
}

export type DepsStatus = "up-to-date" | "dry-run" | "installed" | "failed";

export interface DepsResult {
  file: string;
  packages: string[];
  installedCount: number;
  missing: string[];
  status: DepsStatus;
  command: string[] | null;
  exitCode: number;
}

export interface MultiDepsResult {
  files: string[];
  packages: string[];
  installedCount: number;
  missing: string[];
  status: DepsStatus;
  command: string[] | null;
  exitCode: number;
}

export class DepsError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "DepsError";
  }
}

const PACKAGE_NAME = /^[A-Za-z0-9@._+-]+$/;

export const BASE_PACKAGES_FILENAME = "base.txt";

export function dotfilesConfigDir(home: string): string {
  return dotfilesDirForHome(home);
}

export function basePackagesFileForHome(home: string): string {
  return basePackagesPath(home);
}

export function optionalPackagesFilesForHome(home: string): string[] {
  const dir = packagesDirForHome(home);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".txt") &&
        entry.name !== BASE_PACKAGES_FILENAME &&
        !entry.name.startsWith("."),
    )
    .map((entry) => resolve(dir, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

export function resolvePackageFile(input: string, systemHome = homedir()): string {
  const raw = input.trim();
  if (!raw) {
    throw new DepsError("package file path is empty");
  }
  if (raw === "~") {
    return systemHome;
  }
  if (raw.startsWith("~/")) {
    return resolve(systemHome, raw.slice(2));
  }
  if (isAbsolute(raw)) {
    return resolve(raw);
  }
  return resolve(process.cwd(), raw);
}

export function parsePackageFile(content: string): string[] {
  const packages: string[] = [];
  const seen = new Set<string>();

  const lines = content.split(/\r?\n/);
  lines.forEach((line, index) => {
    const withoutComment = line.replace(/#.*$/, "").trim();
    if (!withoutComment) {
      return;
    }
    if (/\s/.test(withoutComment)) {
      throw new DepsError(
        `invalid package file line ${index + 1}: expected one package name per line`,
      );
    }
    if (withoutComment.startsWith("-") || !PACKAGE_NAME.test(withoutComment)) {
      throw new DepsError(
        `invalid package file line ${index + 1}: invalid package name "${withoutComment}"`,
      );
    }
    if (!seen.has(withoutComment)) {
      seen.add(withoutComment);
      packages.push(withoutComment);
    }
  });

  return packages;
}

export function installDeps(
  rawFile: string,
  options: DepsOptions = {},
  deps: DepsDeps = {},
): DepsResult {
  const result = installDepsFiles([rawFile], options, deps);
  return {
    file: result.files[0] ?? resolvePackageFile(rawFile),
    packages: result.packages,
    installedCount: result.installedCount,
    missing: result.missing,
    status: result.status,
    command: result.command,
    exitCode: result.exitCode,
  };
}

export function installDepsFiles(
  rawFiles: string[],
  options: DepsOptions = {},
  deps: DepsDeps = {},
): MultiDepsResult {
  if (rawFiles.length === 0) {
    throw new DepsError("no package files provided");
  }

  const files: string[] = [];
  const packages: string[] = [];
  const seenPackages = new Set<string>();

  for (const rawFile of rawFiles) {
    const file = resolvePackageFile(rawFile);
    if (!existsSync(file)) {
      throw new DepsError(`package file not found: ${file}`);
    }
    if (!statSync(file).isFile()) {
      throw new DepsError(`package file is not a regular file: ${file}`);
    }
    files.push(file);
    for (const name of parsePackageFile(readFileSync(file, "utf8"))) {
      if (!seenPackages.has(name)) {
        seenPackages.add(name);
        packages.push(name);
      }
    }
  }

  if (packages.length === 0) {
    const target = files.length === 1 ? files[0]! : files.join(", ");
    throw new DepsError(`no packages found in ${target}`);
  }

  const capture = deps.capture ?? runCaptureCommand;
  const interactive = deps.interactive ?? runInteractiveCommand;
  const isRoot = deps.isRoot ?? defaultIsRoot;

  const queryResult = capture("pacman", ["-Qq"]);
  if (queryResult.error) {
    if (queryResult.error.code === "ENOENT") {
      throw new DepsError(
        "pacman not found; only Arch Linux pacman is supported currently",
      );
    }
    throw new DepsError(
      `failed to run pacman: ${queryResult.error.message}`,
    );
  }
  if (queryResult.status !== 0) {
    throw new DepsError(
      "failed to query installed packages with pacman -Qq",
      queryResult.stderr.trim() || undefined,
    );
  }

  const installed = new Set(
    queryResult.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );
  const installedCount = packages.filter((name) => installed.has(name)).length;
  const missing = packages.filter((name) => !installed.has(name));

  if (missing.length === 0) {
    return {
      files,
      packages,
      installedCount,
      missing,
      status: "up-to-date",
      command: null,
      exitCode: 0,
    };
  }

  const root = isRoot();
  const command = root
    ? ["pacman", "-S", "--needed", ...missing]
    : ["sudo", "pacman", "-S", "--needed", ...missing];

  if (options.dryRun) {
    return {
      files,
      packages,
      installedCount,
      missing,
      status: "dry-run",
      command,
      exitCode: 0,
    };
  }

  const installResult = interactive(command[0]!, command.slice(1));
  if (installResult.error) {
    if (installResult.error.code === "ENOENT") {
      throw new DepsError(
        command[0] === "sudo"
          ? "sudo not found; cannot invoke pacman"
          : "pacman not found; only Arch Linux pacman is supported currently",
      );
    }
    throw new DepsError(
      `failed to run ${command[0]}: ${installResult.error.message}`,
    );
  }
  if (installResult.status !== 0) {
    return {
      files,
      packages,
      installedCount,
      missing,
      status: "failed",
      command,
      exitCode: installResult.status ?? 1,
    };
  }

  return {
    files,
    packages,
    installedCount,
    missing,
    status: "installed",
    command,
    exitCode: 0,
  };
}

function defaultIsRoot(): boolean {
  return typeof process.getuid === "function" && process.getuid() === 0;
}
