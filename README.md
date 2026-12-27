# 🗂️ dotf-cli

在类 POSIX 系统上用 Git 管理 dotfiles 和独立配置仓库的命令行工具。

目标很简单：**让一台新机器上的配置文件、独立配置仓库和系统包依赖，都能由一套可版本化的声明恢复出来。**

## 💡 它解决什么问题

管理 dotfiles 常见三种做法各有痛点：手动复制难以追溯；软链接方案需要维护映射；把整个 `$HOME` 当仓库又容易误提交。

`dotf` 的做法：

- 🏠 **主仓库采用 bare repo + `work-tree=$HOME`**：配置文件原地生效，不需要软链接，仓库元数据集中在 `~/.dotfiles`，不会在 `$HOME` 下生成 `.git`。
- 🛡️ **对“整个 `$HOME` 都能被 git 操作”做防呆**：git 子命令走白名单，`dotf add` 会拒绝 `.gitconfig`、受保护路径、已登记的独立仓库、嵌套仓库和宽泛 pathspec。
- 📦 **整目录配置（如 nvim）作为独立仓库**：`$HOME/.config/dotfiles/` 下的声明文件记录需要哪些独立仓库、系统包和排除路径，随主仓库一起分发。
- 🧯 **覆盖前先备份、默认保守**：恢复或导入时先 clone 到临时目录，冲突默认不覆盖，失败会回滚。

想了解每个特性的目的与状态，看 [docs/features.md](docs/features.md)；想了解架构与设计决策，看 [docs/design.md](docs/design.md)。

## ✨ 核心能力

- `dotf init` / `dotf restore`：初始化或恢复主 dotfiles 仓库，冲突可备份，支持空远端仓库
- `dotf add` / `commit` / `push` 等：以主仓库上下文操作配置，带安全校验
- `dotf import` / `dotf repos`：导入、登记和管理独立配置仓库
- `dotf repo <name> <git-cmd>`：以独立仓库为工作目录执行白名单内的 git 命令
- `dotf sync`：恢复主仓库缺失文件，并对主仓库和清单中的独立仓库做 fetch + fast-forward 更新
- `dotf exclude`：在 `excludes/*.txt` 中声明不归主仓库跟踪的路径（默认 `paths.txt`，支持 `--file`），`add` 时强制生效（已登记的独立仓库会自动保护，无需重复排除）
- `dotf deps`：根据纯文本包清单用 pacman 安装缺失系统包（仅 Arch Linux）
- `dotf user` / `dotf status <url>`：管理全局 git 身份，查询远端仓库状态

完整命令见 [docs/commands.md](docs/commands.md)。

## 📥 安装与使用方式

前置依赖：Node.js ≥ 20、git；使用 SSH 地址时需要 OpenSSH；自动安装系统包需要 Arch 的 `pacman` / `sudo`。详见 [docs/dependencies.md](docs/dependencies.md)。

### 方式一：从源码安装（当前可用）

需要 git、Node.js ≥ 20、pnpm，以及位于 `PATH` 中的 pnpm 全局 bin 目录。

```bash
git clone git@github.com:Ly1to/dotf-cli.git
cd dotf-cli
pnpm install
pnpm build
pnpm add --global .
dotf --version
```

- `dist/` 不在仓库中，因此 `pnpm build` 不能省略
- `pnpm add --global .` 会把全局 `dotf` 软链接到源码目录；之后更新只需 `git pull && pnpm install && pnpm build`
- 不想全局安装时，构建后直接运行 `node dist/cli.js` 也可以

### 方式二：安装 GitHub Release 的预构建 tarball（推荐）

从 [Releases](https://github.com/Ly1to/dotf-cli/releases) 下载对应版本的 tarball，例如 `dotf-cli-1.0.0.tgz`：

```bash
pnpm add -g ./dotf-cli-1.0.0.tgz
dotf --version
```

- 不需要克隆源码、安装 TypeScript 或本地构建
- 仍需要 pnpm 和运行时依赖（Node.js ≥ 20、git 等）

### 其他说明

- 不推荐 `pnpm add -g git+<url>` 直接源码安装：安装阶段需要执行构建，要求用户具备开发依赖并处理 pnpm 的构建脚本权限，排查成本较高
- npm registry 与 AUR 分发是后续计划，设计见 [docs/design.md](docs/design.md#分发路线)

## 🚀 快速上手

### 恢复已有 dotfiles

```bash
# 1. 检查远端主仓库状态
dotf status git@github.com:Ly1to/Ly1to-dotfiles.git

# 2. 恢复主仓库到 $HOME（冲突默认不覆盖，可备份）
dotf restore git@github.com:Ly1to/Ly1to-dotfiles.git

# 3. 确认全局 git 身份（未配置时 restore 也会提示）
dotf user
dotf user YourName your@email.com

# 4. 恢复清单中登记的独立配置仓库
dotf repos
dotf import git@github.com:Ly1to/lazy.nvim-config.git --path .config/nvim
```

`restore` 会自动安装主仓库中的包清单，可用 `--no-deps` 跳过。

### 从零开始

```bash
dotf init
dotf user YourName your@email.com

# 在配置所在目录按当前目录解析路径
dotf add ~/.zshrc
cd ~/.config/yazi && dotf add yazi.toml

dotf commit -m "init dotfiles"
git --git-dir="$HOME/.dotfiles" remote add origin git@github.com:You/your-dotfiles.git
dotf push -u origin main
```

### 日常使用

```bash
dotf                     # 主仓库 git status
dotf add -p              # 安全暂存
dotf commit -m "update"
dotf push
dotf log --oneline

dotf sync                                     # 批量拉取更新（不覆盖本地修改）

dotf exclude .local/share/uv                  # 声明其他不跟踪的路径
# 已在 repos/config.tsv 登记的独立仓库无需 exclude，dotf add 会自动拒绝
dotf deps ~/.config/dotfiles/packages/base.txt # 安装缺失系统包
```

## 📚 文档

| 文档 | 内容 |
|------|------|
| [docs/commands.md](docs/commands.md) | 命令速查 |
| [docs/features.md](docs/features.md) | 特性清单：各命令的目的与实现状态 |
| [docs/design.md](docs/design.md) | 项目设计：仓库模型、设计决策、待实现设计 |
| [docs/dependencies.md](docs/dependencies.md) | 运行时与开发依赖 |
| [docs/package-list-format.md](docs/package-list-format.md) | 包列表文件格式 |

## 🛠️ 开发

```bash
pnpm install
pnpm test        # 构建并运行 node --test
```

开发依赖与命令见 [docs/dependencies.md](docs/dependencies.md)。
