# 命令速查

命令用法与参数速查。特性目的见 [features.md](features.md)，设计见 [design.md](design.md)。

## 主仓库管理

```bash
dotf                              # 等价于 dotf status
dotf status                       # 主仓库本地 git status
dotf <git-cmd> [args...]          # 对主仓库执行允许的 git 命令
```

允许透传的 git 命令：

```text
add, checkout, commit, diff, fetch, log, mv, pull, push, reset, rm, show, status
```

其他 git 子命令会被拒绝并返回退出码 2。

`dotf add` 的额外保护：

- 拒绝 `.gitconfig`（包括 `-f` 和 glob）
- 拒绝 `excludes/*.txt` 中的路径
- 拒绝 `repos/config.tsv` 中登记的独立仓库路径（无需重复写入排除清单）
- 拒绝 `info/exclude` 中的路径
- 拒绝指向 `$HOME` 本身的宽泛 pathspec（如在家目录执行 `dotf add .`）
- 拒绝嵌套的独立 Git 仓库路径
- 被排除文件如果因宽泛 pathspec 进入 index，会自动移出并返回非零

相对路径按当前工作目录解析：

```bash
cd ~/.config/yazi && dotf add yazi.toml
```

## 排除主仓库路径

```bash
dotf exclude [--file <name.txt>] <path...>
```

- 默认将路径写入 `$DOTFILES_HOME/.config/dotfiles/excludes/paths.txt`；`--file` 可写入同目录下其他 `*.txt`
- 读取 `excludes/` 下所有直接子文件 `*.txt`（忽略隐藏文件、子目录、非 `.txt`，按文件名排序）合并去重
- 同步写入 `$DOTFILES_REPO/info/exclude`
- 已在 `repos/config.tsv` 登记的独立仓库路径无需重复写入，`dotf add` 会自动拒绝
- 路径必须在 `$DOTFILES_HOME` 内
- 不允许排除 `.config/dotfiles` 目录或其内容
- 去重并保留已有注释和顺序
- 如果路径已被主仓库跟踪，仅警告，不自动取消跟踪

示例：

```bash
dotf exclude .local/share/uv
dotf exclude --file local.txt .cache-tool
```

已在 `repos/config.tsv` 登记的独立仓库（如 `.config/nvim`）无需再执行 `dotf exclude`。

## 初始化、身份与远程状态

```bash
dotf init
dotf user [<name> <email>]
dotf status <github-ssh-url>
```

- `init`：创建本地 bare 主仓库，设置 `HEAD=main`、`status.showUntrackedFiles=no`、`info/exclude`
- `user`：查看或设置全局 `user.name` / `user.email`；不把身份保存到 dotfiles 仓库
- `status <url>`：用 `git ls-remote` 查询远端状态，输出 `ok` / `empty` / `unreachable`

## 导入仓库

```bash
dotf import <github-ssh-url> [--path <path>]
dotf restore <github-ssh-url> [--no-deps]
```

- `import`：导入独立配置仓库，目标路径来自 `config.tsv`、`--path` 或交互询问
- `restore`：导入主 dotfiles 仓库（bare + work-tree）；完成后若全局 git 身份缺失会输出提示
- 冲突时询问是否备份，默认 `N`；备份位于 `$DOTFILES_HOME/.dotfiles-backup/`

`restore` 成功后自动处理依赖：

- `$DOTFILES_HOME/.config/dotfiles/packages/base.txt`：自动安装
- `$DOTFILES_HOME/.config/dotfiles/packages/` 下其他 `*.txt`：交互式逐个询问 `[y/N]`，默认 `N`
- 非交互环境跳过可选文件
- `--no-deps`：跳过全部依赖安装

## 同步更新

```bash
dotf sync
```

- 主仓库：恢复缺失的已跟踪文件，不覆盖本地已有修改；有 origin 时 fetch + fast-forward 更新
- 独立仓库：本地不存在时 clone；已存在时 fetch + fast-forward 更新
- 本地有修改、分叉、无 upstream 或 detached HEAD：报告失败，不覆盖、不自动合并
- 单个仓库失败不影响其他仓库，最后汇总；存在失败时返回非零退出码

## 依赖安装

```bash
dotf deps <file> [--dry-run]
```

- 文件为纯文本包列表，每行一个包，支持 `#` 注释；格式详见 [package-list-format.md](package-list-format.md)
- 通过 `pacman -Qq` 检查，仅用 `pacman -S --needed` 安装缺失包
- 非 root 使用 `sudo pacman`，root 直接使用 `pacman`
- `--dry-run` 只输出缺失项和命令
- 当前只支持 pacman，暂不支持 AUR

## 独立仓库清单

```bash
dotf repos
dotf repos scan [--write]
dotf repo add <name> <url> <path>
dotf repo rm <name...>
dotf repo <name> <git-cmd> [args...]
```

- `repos`：列出 `config.tsv`
- `repos scan`：只扫描 `$DOTFILES_HOME/.config` 的直接子目录，不递归
  - 默认预览，`--write` 才写入
  - TTY 交互下未带 `--write` 时询问 `[y/N]`，默认 `N`
  - 保留已有条目和注释，只追加新条目
- `repo add`：手动登记，路径必须在 `$DOTFILES_HOME` 内
- `repo rm`：删除清单条目，不删除本地目录或远程仓库
- `repo <name> <git-cmd>`：在清单中指定独立仓库目录内执行 git 命令；与主仓库透传使用同一白名单（见[主仓库管理](#主仓库管理)），退出码透传

清单文件：

```text
$DOTFILES_HOME/.config/dotfiles/repos/config.tsv
```

## 基础命令

```bash
dotf help | --help | -h
dotf --version | -v
```

## 环境变量

```text
DOTFILES_HOME   工作目录 / work-tree，默认 $HOME
DOTFILES_REPO   主 bare 仓库路径，默认 $DOTFILES_HOME/.dotfiles
```
