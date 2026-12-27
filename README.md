# dotf-cli

在类 POSIX 系统上用 Git 管理 dotfiles 和独立配置仓库的命令行工具，目标是在新机器上**十分钟内恢复完整配置**。

核心模型：主 dotfiles 仓库是 bare 仓库，工作区就是 `$HOME`，因此无需软链接即可直接跟踪零散配置文件；整目录配置（如 nvim）作为独立仓库登记在主仓库的清单中，由 `dotf` 统一管理。

## 前置依赖

- Node.js ≥ 20
- git
- OpenSSH（使用 `git@github.com:...` 等 SSH 地址时）
- Arch Linux 的 `pacman` / `sudo`（仅自动安装系统包时需要）

完整说明见 [docs/dependencies.md](docs/dependencies.md)。

## 安装

```bash
pnpm install
pnpm build
pnpm add --global .
```

安装后 `dotf` 位于 pnpm 全局 bin 目录，确认它在 `PATH` 中：

```bash
dotf --version
```

## 十分钟开始

### 场景 A：恢复已有 dotfiles（新机器）

```bash
# 1. 检查远端主仓库是否存在
dotf status git@github.com:Ly1to/Ly1to-dotfiles.git

# 2. 恢复主仓库到 $HOME（冲突文件默认不覆盖，可备份）
dotf restore git@github.com:Ly1to/Ly1to-dotfiles.git

# 3. 确认全局 git 身份；未配置时 restore 也会提示
dotf user
dotf user YourName your@email.com

# 4. 恢复清单中登记的独立配置仓库（如 nvim）
dotf repos
dotf import git@github.com:Ly1to/lazy.nvim-config.git --path .config/nvim
```

`restore` 会自动安装主仓库里的包清单（可用 `--no-deps` 跳过这些安装）。

### 场景 B：从零开始

```bash
# 1. 初始化主 bare 仓库（默认 ~/.dotfiles），并设置全局 git 身份
dotf init
dotf user YourName your@email.com

# 2. 在配置所在目录把文件加入主仓库（按当前目录解析路径）
dotf add ~/.zshrc
cd ~/.config/yazi && dotf add yazi.toml

# 3. 提交并推送到远端
dotf commit -m "init dotfiles"
git --git-dir="$HOME/.dotfiles" remote add origin git@github.com:You/your-dotfiles.git
dotf push -u origin main
```

### 日常使用

```bash
dotf                     # 主仓库 git status
dotf add -p              # 安全暂存，拒绝 .gitconfig、受保护路径和宽泛 pathspec
dotf commit -m "update"
dotf push
dotf log --oneline

# 让主仓库忽略由独立仓库管理的目录
dotf exclude .config/nvim .config/mpv

# 根据包清单安装缺失的系统包
dotf deps ~/.config/dotfiles/packages/base.txt
```

## 文档

| 文档 | 内容 |
|------|------|
| [docs/commands.md](docs/commands.md) | 命令速查 |
| [docs/features.md](docs/features.md) | 特性清单：各命令的目的与实现状态 |
| [docs/design.md](docs/design.md) | 项目设计：仓库模型、设计决策、待实现设计 |
| [docs/dependencies.md](docs/dependencies.md) | 运行时与开发依赖 |
| [docs/package-list-format.md](docs/package-list-format.md) | 包列表文件格式 |

## 开发

```bash
pnpm install
pnpm test        # 构建并运行 node --test
```

开发依赖与命令见 [docs/dependencies.md](docs/dependencies.md)。
