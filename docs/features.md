# dotf 功能状态

本文档跟踪 `dotf-cli` 当前已实现和待实现的功能。命令速查见 [commands.md](commands.md)，详细设计见 [design.md](design.md)。

## 已实现

### CLI 基础

- [x] `dotf help` / `dotf --help` / `dotf -h`
- [x] `dotf --version` / `dotf -v`
- [x] 环境变量支持：
  - `DOTFILES_HOME`：work-tree，默认 `$HOME`
  - `DOTFILES_REPO`：主 bare 仓库路径，默认 `$DOTFILES_HOME/.dotfiles`
- [x] 参数错误、操作失败返回非零退出码

### Git 身份

- [x] `dotf user`：查看全局 `user.name` / `user.email`
- [x] `dotf user <name> <email>`：写入全局 git config，不保存身份文件
- [x] `dotf restore` 成功后检查全局身份，缺失时仅输出提示
- [x] `init` / `restore` 的 `info/exclude` 包含 `/.gitconfig`
- [x] `dotf add` 拒绝跟踪 `.gitconfig`，包括显式路径、`-f` 和宽泛 pathspec
- [x] 尝试暂存 `.gitconfig` 时自动移出 index 并返回非零

### 主仓库初始化

- [x] `dotf init`：初始化本地 bare repo
- [x] 显式设置 `HEAD` 为 `refs/heads/main`
- [x] 设置 `status.showUntrackedFiles=no`
- [x] 创建 `info/exclude`，包含 `/.dotfiles/`、`/.dotfiles-backup/`、`/.gitconfig`
- [x] 支持已存在的空目录
- [x] 重复执行返回 `already-initialized`，保留现有内容
- [x] 拒绝非空非 Git 目录或非 bare 仓库
- [x] 不自动 commit

### 主仓库 git 透传

- [x] `dotf`（无参数）执行主仓库的 `git status`
- [x] `dotf status` 执行主仓库本地 `git status`
- [x] 只将白名单内的 git 子命令透传给主仓库：

  ```text
  add, checkout, commit, diff, fetch, log, mv, pull, push, reset, rm, show, status
  ```

  透传时执行：

  ```bash
  git --git-dir="$DOTFILES_REPO" --work-tree="$DOTFILES_HOME" "$@"
  ```

- [x] 白名单之外的 git 子命令拒绝执行，返回退出码 2
- [x] 相对路径按当前工作目录解析，例如在 `~/.config/yazi` 执行 `dotf add yazi.toml`
- [x] 透传 git 退出码
- [x] 主仓库不存在时提示先执行 `dotf restore <github-ssh-url>`

### 远程仓库状态

- [x] `dotf status <github-ssh-url>`
- [x] 支持 GitHub SSH URL 形式（`git@github.com:...`、`ssh://git@github.com/...`、`ssh.github.com`）
- [x] 不 clone，通过 `git ls-remote --symref <url> HEAD` 查询
- [x] 输出 `ok` / `empty` / `unreachable`
- [x] 设置 `GIT_TERMINAL_PROMPT=0` 和 20 秒超时

### 导入独立配置仓库

- [x] `dotf import <github-ssh-url> [--path <path>]`
- [x] 从 `$DOTFILES_HOME/.config/dotfiles/repos/config.tsv` 按 URL 查找目标路径
- [x] URL 规范化匹配（SSH / HTTPS、`.git` 后缀、大小写）
- [x] `--path` 与 `config.tsv` 路径不一致时报错
- [x] 未命中清单时使用 `--path`，否则交互询问相对 `$HOME` 的路径
- [x] 路径必须位于 `$DOTFILES_HOME` 内，拒绝主仓库和备份目录等保留路径
- [x] 目标不存在或为空目录时直接导入
- [x] 目标已是同一仓库时返回 `already-imported`
- [x] 目标冲突（文件、非空目录、不同仓库）时询问是否备份，默认 `N`
- [x] 备份到 `$DOTFILES_HOME/.dotfiles-backup/<timestamp>/<path>`
- [x] 先 clone 到临时目录，成功后再备份并替换，失败自动清理
- [x] 导入未登记仓库成功后询问是否写入 `config.tsv`，默认 `N`
- [x] 写入 `config.tsv` 时保留原有注释和顺序，原子写入

### 导入主 dotfiles 仓库

- [x] `dotf restore <github-ssh-url> [--no-deps]`
- [x] 使用 bare repo + `work-tree=$DOTFILES_HOME`
- [x] 目标 bare 仓库路径为 `$DOTFILES_REPO`
- [x] 目标路径不存在或为空目录时继续
- [x] 目标已是同一仓库时返回 `already-imported`
- [x] 目标已存在且不是同一仓库时拒绝覆盖
- [x] 先 clone `--bare` 到临时目录
- [x] 设置 `status.showUntrackedFiles=no`
- [x] 创建 `info/exclude`，忽略主仓库目录和备份目录
- [x] 检查远端 HEAD 跟踪文件与 `$HOME` 下现有文件的冲突
- [x] 冲突时询问是否备份，默认 `N`；拒绝时不修改任何文件
- [x] 备份到 `$DOTFILES_HOME/.dotfiles-backup/<timestamp>/`
- [x] 成功 checkout 后再移动 bare 仓库到目标位置
- [x] checkout / 移动失败时回滚备份并清理新写入的跟踪文件
- [x] 支持空远端仓库（0 个文件）
- [x] 导入成功后自动安装 `$DOTFILES_HOME/.config/dotfiles/packages/base.txt`（缺失或为空则跳过）
- [x] 扫描 `packages/` 目录其他 `*.txt` 可选包清单（直接子文件、排除 `base.txt`）
- [x] 交互式 TTY 下逐个询问 `[y/N]`，默认拒绝；非交互默认跳过
- [x] 多个被选中的可选文件合并去重后一次安装
- [x] 空或格式错误的可选文件跳过并提示
- [x] `--no-deps` 跳过自动依赖安装（含 base 和可选文件）

### 系统依赖安装

- [x] `dotf deps <file> [--dry-run]`
- [x] 纯文本包清单：每行一个包
- [x] 支持 `#` 注释和空行，自动去重
- [x] 校验包名，拒绝 `-` 开头和非法字符
- [x] 通过 `pacman -Qq` 获取已安装包
- [x] 只安装缺失包：`pacman -S --needed`
- [x] 非 root 使用 `sudo pacman`；root 直接使用 `pacman`
- [x] 不增加额外确认，由 pacman 自身交互确认
- [x] `--dry-run` 只输出缺失项和将执行的命令
- [x] 不支持 pacman 的环境明确报错
- [x] 主仓库自动依赖读取路径：
  `$DOTFILES_HOME/.config/dotfiles/packages/base.txt`
- [x] 可选包清单目录：
  `$DOTFILES_HOME/.config/dotfiles/packages/*.txt`

### 声明文件目录分类

- [x] 独立仓库清单迁移到 `~/.config/dotfiles/repos/config.tsv`
- [x] 包列表迁移到 `~/.config/dotfiles/packages/*.txt`
- [x] 新增 `src/layout.ts` 统一管理声明文件路径
- [x] `dotf exclude` 写入 `excludes/paths.txt` 并同步 `info/exclude`
- [x] `dotf add` 按 `excludes/paths.txt` 和 `info/exclude` 强制拒绝受保护路径
- [x] `dotf add` 拒绝 `.gitconfig`、嵌套仓库、宽泛 `$HOME` pathspec，并自动撤销误暂存的排除文件

### 独立仓库清单管理

- [x] `dotf repos`：列出 `config.tsv` 中登记的独立仓库
- [x] `dotf repos scan [--write]`：只扫描 `$DOTFILES_HOME/.config` 直接子目录，不递归
- [x] 识别直接子目录中的独立 Git 仓库（`.git`）并读取 `origin`
- [x] 报告 `new` / `existing` / `conflict` / `skipped`
- [x] 默认预览，`--write` 写入；TTY 交互下默认拒绝询问
- [x] 保留已有清单和注释，只追加新条目，不删除本地不存在的条目
- [x] `dotf repo add <name> <url> <path>`：校验唯一性和路径范围，原子追加
- [x] `dotf repo rm <name...>`：删除清单条目，不删除本地目录或远程仓库
- [x] 允许手动登记路径暂时不存在；路径存在但非 Git 仓库时警告

### 基础测试

- [x] `status`、`import`、`restore`、`deps`、`init`、`repos scan`、`repo add/rm`、`exclude`、主仓库 git 透传测试
- [x] 当前测试总数：78，全部通过

## 待实现

### 主仓库维护

- [ ] `dotf init --remote <url>` 或等价主仓库初始化方式（可评估是否与 `restore` 合并）
- [ ] `dotf exclude --list` / `--rm`（可选扩展）

### 独立仓库管理扩展

- [ ] `dotf repo <name> <git-args...>`：向指定独立仓库透传 git 命令
- [ ] `dotf repos` 展示存在性、分支和 dirty 状态
- [ ] 更细的 `repos scan` 输出与冲突处理选项

### 同步与检查

- [ ] `dotf sync`：
  - 主仓库只恢复缺失的已跟踪文件，不覆盖本地修改
  - 独立仓库不存在时 clone；已存在时 fetch + fast-forward
  - 有本地修改、分叉、无 upstream、detached HEAD 时记录失败但不覆盖
  - 单个仓库失败不影响其他仓库，最后汇总退出码
- [ ] `dotf doctor`：
  - 扫描主仓库和独立仓库已跟踪文件
  - 检测 `.ssh`、history、token、key、password、`.env`、chromium 等敏感项
  - 检查主仓库存在性、`config.tsv` 可解析性、`showUntrackedFiles` 等状态
  - 可根据 `base.txt` 报告缺失依赖但不自动安装
- [ ] `dotf sync --deps`（如需要）显式触发依赖安装

### 补全与分发

- [ ] `dotf completion zsh`
- [ ] 包内附带 `_dotf` zsh 补全文件
- [ ] npm 发布流程
- [ ] AUR PKGBUILD（包名计划 `dotf-cli`）

### 依赖管理扩展

- [ ] AUR 支持（`yay` / `paru`，例如 `zinit`）
- [ ] 其他发行版包管理器（如 Fedora `dnf`）
- [ ] 可选包 / 分组依赖清单格式（当前只支持纯文本 pacman 包列表）
- [ ] `dotf deps --yes` 或非交互模式（如需要）

### 其他设计项

- [ ] `dotf help <cmd>` 子命令帮助
- [ ] 更完整的 README / 使用文档
- [ ] `dotf status` 与本地/远端参数规则进一步整理（当前：无参数本地，单个 GitHub SSH URL 查询远端）
