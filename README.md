# dotf-cli

Manage dotfiles and standalone configuration repositories.

## Implemented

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

1. If the URL already exists in `~/.config/dotfiles/config.tsv`, use its `path`.
2. Otherwise use `--path` (relative to `$DOTFILES_HOME` or an absolute path inside it).
3. Otherwise prompt for a target path interactively.

Conflict handling:

- Non-empty target that is not the same repository triggers a backup prompt with default `N`.
- Confirming backs up the existing target to `~/.dotfiles-backup/<timestamp>/<path>`.
- Cancelling leaves all existing files untouched.
- Empty directories and already-imported repos with the same remote are handled without backup.

After a successful import of an unregistered repository, the CLI asks whether to add it to `config.tsv` (default `N`).

## Development

```bash
pnpm install
pnpm test
pnpm add --global .
```

`pnpm add --global .` links the local package so `dotf` is available in `~/.local/share/pnpm/bin`.

See [DESIGN.md](DESIGN.md) for the full planned CLI design.
