# dotf-cli

Manage dotfiles and standalone configuration repositories.

## Implemented

### `dotf init`

Initialize the local main bare repository:

```bash
dotf init
```

Behavior:

- Creates a bare repository at `$DOTFILES_REPO` (default `$DOTFILES_HOME/.dotfiles`).
- Sets `HEAD` to `refs/heads/main`.
- Sets `status.showUntrackedFiles=no`.
- Creates `info/exclude` entries for the main repo directory and `.dotfiles-backup/`.
- Re-running on an existing bare repository reports `already-initialized` and preserves existing content.
- Accepts an existing empty directory; refuses a non-empty directory or non-bare Git repository.
- Does not create a commit.

### `dotf user [<name> <email>]`

Show or set global git identity: 

```bash
dotf user
dotf user LycOorWSL elst.george7@gmail.com
```

- Writes `git config --global --replace-all user.name` and `user.email`
- Does not store identity in the dotfiles repository
- `dotf restore` prints a hint when global user name/email is missing

### Main repository git passthrough

`dotf` wraps the main dotfiles repository as:

```bash
git --git-dir="$DOTFILES_REPO" --work-tree="$DOTFILES_HOME" <args...>
```

The git process runs in the current working directory, so relative paths resolve from the directory where `dotf` is executed, just like normal git. For example, inside `~/.config/yazi`:

```bash
dotf add yazi.toml   # adds ~/.config/yazi/yazi.toml
```

- `dotf` (no arguments) runs `git status`
- `dotf status` runs local `git status` on the main repository
- Only an explicit allowlist of git subcommands is accepted:

```text
add, checkout, commit, diff, fetch, log, mv, pull, push, reset, rm, show, status
```

Examples:

```bash
dotf add -p
dotf commit -m "update config"
dotf push
dotf log --oneline
dotf diff
dotf rm .old-config
```

Any other git subcommand is rejected with exit code 2 and an explanatory message.

`dotf add` is guarded:

- `.gitconfig` is refused (including `-f` and globs); use `dotf user` instead
- paths listed in `$DOTFILES_HOME/.config/dotfiles/excludes/paths.txt` are refused
- paths ignored by `info/exclude` are refused, even with `-f`
- broad pathspecs targeting `$HOME` (e.g. `dotf add .` from home) are refused
- explicit nested Git repository paths are refused
- any excluded files that slip into the index through a glob are removed automatically and the command returns non-zero

### `dotf exclude <path...>`

Record paths that must not be tracked by the main repository:

```bash
dotf exclude .config/nvim .config/mpv
```

- Writes to `$DOTFILES_HOME/.config/dotfiles/excludes/paths.txt`
- Syncs rules into `$DOTFILES_REPO/info/exclude`
- Paths must be inside `$DOTFILES_HOME`; cannot exclude `.config/dotfiles` itself or its contents
- Warns if a path is already tracked (does not untrack it)
- Does not delete local files

Custom commands take precedence: `init`, `status <github-ssh-url>`, `import`, `restore`, `deps`, `help`, `--help`, `--version`.

### `dotf status <github-ssh-url>`

Check a GitHub dotfiles repository without cloning it. Supports GitHub SSH URLs such as:

```bash
dotf status git@github.com:Ly1to/Ly1to-dotfiles.git
```

Output:

```text
repository  git@github.com:Ly1to/Ly1to-dotfiles.git
status      empty
branch      -
head        -
```

When a single argument is a valid GitHub SSH URL, `dotf status` queries the remote repository instead of running local `git status`.

`status` values:

- `ok`: repository is reachable and has a HEAD commit
- `empty`: repository is reachable but has no commits
- `unreachable`: failed to contact the repository (exit code 1)

### `dotf import <github-ssh-url> [--path <path>]`

Import an independent configuration repository into `$DOTFILES_HOME`.

```bash
dotf import git@github.com:Ly1to/lazy.nvim-config.git --path .config/nvim
```

Target path resolution:

1. If the URL already exists in `~/.config/dotfiles/repos/config.tsv`, use its `path`.
2. Otherwise use `--path` (relative to `$DOTFILES_HOME` or an absolute path inside it).
3. Otherwise prompt for a target path interactively.

Conflict handling:

- Non-empty target that is not the same repository triggers a backup prompt with default `N`.
- Confirming backs up the existing target to `~/.dotfiles-backup/<timestamp>/<path>`.
- Cancelling leaves all existing files untouched.
- Empty directories and already-imported repos with the same remote are handled without backup.

After a successful import of an unregistered repository, the CLI asks whether to add it to `config.tsv` (default `N`).

### `dotf repos` / `dotf repos scan` / `dotf repo add|rm`

Manage the independent repository manifest `$DOTFILES_HOME/.config/dotfiles/repos/config.tsv`.

```bash
dotf repos
dotf repos scan
dotf repos scan --write
dotf repo add nvim git@github.com:Ly1to/lazy.nvim-config.git .config/nvim
dotf repo rm nvim
```

#### `dotf repos`

List entries from `config.tsv`.

#### `dotf repos scan [--write]`

- Scans only direct children of `$DOTFILES_HOME/.config` (non-recursive).
- A direct child is considered a repository if it contains `.git`.
- Reads `origin` via `git remote get-url origin`; skips repositories without `origin`.
- Reports `new`, `existing`, `conflict`, `skipped`.
- Preserves existing `config.tsv` entries and comments; only appends new entries.
- Default is preview only; pass `--write` to write. In an interactive TTY, it prompts `[y/N]` before writing.

#### `dotf repo add <name> <url> <path>`

- Validates unique name/URL/path.
- Path is relative to `$DOTFILES_HOME` (also supports `~/...` and absolute paths inside it).
- Rejects paths outside `$DOTFILES_HOME` and reserved paths such as the main repo and backup directory.
- Paths may not exist yet; existing non-Git paths produce a warning.
- Appends atomically while preserving comments and order.

#### `dotf repo rm <name...>`

- Removes matching entries from `config.tsv`.
- Errors if any name is missing; preserves comments and other entries.
- Does not delete local directories or remote repositories.

### `dotf restore <github-ssh-url> [--no-deps]`

Import the main dotfiles repository as a bare repository and check it out into `$DOTFILES_HOME`.

```bash
dotf restore git@github.com:Ly1to/Ly1to-dotfiles.git
dotf restore git@github.com:Ly1to/Ly1to-dotfiles.git --no-deps
```

Behavior:

- Bare repository target: `$DOTFILES_REPO` (default `$DOTFILES_HOME/.dotfiles`).
- Work-tree target: `$DOTFILES_HOME` (default `$HOME`).
- Configures `status.showUntrackedFiles=no` and creates `info/exclude` entries for the main repo directory, backup directory, and `.gitconfig`.
- Checks tracked files from remote `HEAD` for conflicts with existing files in `$HOME`.
- Conflicts trigger a backup prompt with default `N`:
  - confirming backs up conflicting files to `~/.dotfiles-backup/<timestamp>/`;
  - cancelling leaves all existing files untouched.
- Clones into a temporary directory first; only after successful checkout is the bare repo moved into place.
- If the target path already contains the same repository, reports `already-imported`.
- If the target path exists and is not the same repository, refuses to overwrite.
- Empty remote repositories are supported (no checkout, zero tracked files).
- After a successful import, prints a hint if global `user.name` / `user.email` is not configured.
- After a successful import, syncs `excludes/paths.txt` into `info/exclude` and automatically installs packages from `$DOTFILES_HOME/.config/dotfiles/packages/base.txt` when present.
- Other `*.txt` files directly under `$DOTFILES_HOME/.config/dotfiles/packages/` are optional package lists:
  - in an interactive TTY, each file is offered with `[y/N]` (default `N`);
  - in non-interactive use, optional files are skipped;
  - selected optional files are merged, deduplicated, and installed in one pacman call.
- Use `--no-deps` to skip both base and optional package installation.

### `dotf deps <file> [--dry-run]`

Install missing system packages from a plain-text package list using pacman.

```bash
dotf deps ~/.config/dotfiles/packages/base.txt
dotf deps ~/.config/dotfiles/packages/dev.txt --dry-run
```

Package file format: one package per line, `#` comments and blank lines are ignored.

```text
# zsh dependencies
zsh
git
coreutils
fzf
yazi
zoxide
neovim
vim
fastfetch
```

Behavior:

- Validates package names and removes duplicates.
- Queries installed packages via `pacman -Qq`.
- Installs only missing packages with `pacman -S --needed`.
- Uses `sudo pacman` for non-root users, and `pacman` directly when running as root.
- `--dry-run` prints missing packages and the command without modifying the system.
- Currently only supports Arch Linux / pacman; AUR packages such as `zinit` are not handled yet.

## Development

```bash
pnpm install
pnpm test
pnpm add --global .
```

`pnpm add --global .` links the local package so `dotf` is available in `~/.local/share/pnpm/bin`.

Docs:

- [Commands](docs/commands.md) - concise command reference
- [Dependencies](docs/dependencies.md) - runtime and development dependencies
- [Package list format](docs/package-list-format.md) - plain-text package list syntax
- [Features](docs/features.md) - implemented and planned features
- [Design](docs/design.md) - full CLI design
