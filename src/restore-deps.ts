import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  optionalPackagesFilesForHome,
  parsePackageFile,
} from "./deps.js";
import { isAffirmative, type Prompter } from "./prompt.js";

export interface OptionalPackageFile {
  file: string;
  name: string;
  packages: string[];
  error: string | null;
}

export interface SelectOptionalOptions {
  prompt: Prompter;
  interactive: boolean;
  out: (text: string) => void;
}

export function discoverOptionalPackageFiles(home: string): OptionalPackageFile[] {
  return optionalPackagesFilesForHome(home).map((file) => {
    try {
      return {
        file,
        name: basename(file),
        packages: parsePackageFile(readFileSync(file, "utf8")),
        error: null,
      };
    } catch (error) {
      return {
        file,
        name: basename(file),
        packages: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

export async function selectOptionalPackageFiles(
  infos: OptionalPackageFile[],
  options: SelectOptionalOptions,
): Promise<string[]> {
  const selectable = infos.filter((info) => !info.error && info.packages.length > 0);
  if (infos.length === 0) {
    return [];
  }

  options.out(`optional    ${infos.length} package file(s) found\n`);
  for (const info of infos) {
    if (info.error) {
      options.out(`  ${info.name}  skipped (${info.error})\n`);
      continue;
    }
    if (info.packages.length === 0) {
      options.out(`  ${info.name}  skipped (no packages)\n`);
      continue;
    }
    const preview = info.packages.slice(0, 5).join(", ");
    const more =
      info.packages.length > 5
        ? `, ... (+${info.packages.length - 5})`
        : "";
    options.out(
      `  ${info.name} (${info.packages.length}): ${preview}${more}\n`,
    );
  }

  if (selectable.length === 0) {
    options.out("optional    no selectable package files\n");
    return [];
  }

  if (!options.interactive) {
    options.out("optional    skipped (non-interactive)\n");
    return [];
  }

  const selected: string[] = [];
  for (const info of selectable) {
    const answer = await options.prompt.question(
      `Install packages from ${info.name}? [y/N] `,
    );
    if (isAffirmative(answer)) {
      selected.push(info.file);
    }
  }
  return selected;
}
