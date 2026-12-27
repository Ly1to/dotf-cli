# 依赖说明

本文档列出 `dotf-cli` 的运行依赖、按需依赖和开发依赖。

## 基础运行依赖

以下依赖是所有命令正常运行所必需的：

| 依赖 | 版本 / 说明 | 用途 |
|------|-------------|------|
| Node.js | ≥ 20（`package.json` 的 `engines.node`） | 运行 `dist/cli.js`；`node` 需在 `PATH` 中 |
| git | 建议 ≥ 2.8 | 所有仓库操作、主仓库透传、远程状态查询；`git ls-remote --symref` 需要 2.8+，`git remote get-url` 需要 2.7+ |
| OpenSSH | 使用 SSH 地址时必需 | `dotf status <url>`、`dotf import`、`dotf restore` 访问 `git@github.com:...` 或 `ssh://...` 时使用；HTTPS 地址不需要 |

### OpenSSH 注意事项

- 需要已配置可用的 SSH 密钥与 `~/.ssh/config`。
- 首次连接 `github.com` 前需接受主机密钥（写入 `known_hosts`），否则非交互调用可能阻塞并触发 20 秒超时。
- 内部调用 git 时设置了 `GIT_TERMINAL_PROMPT=0`，不会弹出交互式认证提示；无人值守场景建议使用 `ssh-agent` 或无口令密钥。

## 按需系统依赖

仅在使用依赖安装相关功能时需要：

| 依赖 | 使用场景 | 说明 |
|------|----------|------|
| pacman | `dotf deps`、`dotf restore` 自动安装包 | 当前仅支持 Arch Linux；不支持 AUR |
| sudo | `dotf deps` / `dotf restore`（非 root 用户） | 通过 `sudo pacman -S --needed` 安装；root 用户直接调用 `pacman`，不需要 `sudo` |

## 运行环境要求

- 类 POSIX 环境（Linux / macOS）：代码依赖 `$HOME`、`~/` 展开和 POSIX 路径语义，不支持 Windows。
- 可写的 `$DOTFILES_HOME` 与 `$DOTFILES_REPO` 父目录：`restore` / `import` 会在目标父目录下创建临时目录并移动内容。
- git 全局身份（`user.name` / `user.email`）：执行 `dotf commit` 前需要配置，可用 `dotf user <name> <email>` 设置；未配置时 `dotf restore` 结束会输出提示。
- `dotf` 可执行入口需在 `PATH` 中（全局安装后位于 pnpm 全局 bin 目录）。

## 不需要的依赖

- **shell 工具**：代码通过 `spawnSync` 直接调用 `git`、`pacman`、`sudo`，不经过 shell，不依赖 bash、coreutils、curl、tar 等。
- **交互式终端（TTY）**：交互式提示只在 TTY 下出现；非交互环境使用默认值（`N` 或跳过），不影响基本功能。

## 开发依赖

仅开发、构建和测试需要，运行时不需要：

| 依赖 | 说明 |
|------|------|
| pnpm | 安装依赖、运行脚本、全局链接本地包 |
| TypeScript（`typescript`） | 编译 `src/` 到 `dist/` |
| `@types/node` | Node.js 类型定义 |
| Node.js ≥ 20 | 运行类型检查后的构建与 `node --test` 测试 |

常用命令：

```bash
pnpm install            # 安装开发依赖
pnpm build              # tsc 编译 + postbuild（设置 dist/cli.js 可执行位）
pnpm test               # 构建并运行 test/*.test.mjs
pnpm add --global .     # 全局链接本地包，提供 dotf 命令
```

## 环境变量

```text
DOTFILES_HOME   工作目录 / work-tree，默认 $HOME
DOTFILES_REPO   主 bare 仓库路径，默认 $DOTFILES_HOME/.dotfiles
```
