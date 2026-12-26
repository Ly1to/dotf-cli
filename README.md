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

## Development

```bash
pnpm install
pnpm test
pnpm add --global .
```

`pnpm add --global .` links the local package so `dotf` is available in `~/.local/share/pnpm/bin`.

See [DESIGN.md](DESIGN.md) for the full planned CLI design.
