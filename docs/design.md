# dotf 实现设计

本文档记录 `dotf-cli` 的详细设计，对应 `~/README.md` 中的管理方案。命令速查见 [commands.md](commands.md)，实现进度见 [features.md](features.md)。

## 仓库划分

整体包含三类仓库：

1. **`dotf-cli`**：本目录对应的通用 CLI 工具仓库。
   - 包名使用 `dotf-cli`，安装后提供 `dotf` 命令。
   - 只包含通用实现、测试、补全脚本和文档，不包含个人 dotfiles 内容。
   - 不硬编码个人用户名、GitHub 地址或具体配置文件列表。
2. **`Ly1to-dotfiles`**：主 dotfiles 配置仓库。
   - 本机上通过 bare repo + `work-tree=$HOME` 使用，bare 仓库默认位于 `~/.dotfiles`。
   - 跟踪 `.zshrc`、`.gitconfig`、`.config/yazi`、`.local/bin` 等零散配置。
   - 还跟踪 `~/.config/dotfiles/` 下的分类声明文件：`repos/config.tsv`（独立仓库清单）、`packages/base.txt` 和 `packages/*.txt`（包清单），以及后续的 `excludes/paths.txt`（受保护路径清单）。
   - 不包含 `dotf-cli` 源码。
3. **独立配置仓库**：`nvim`、`mpv` 等整个目录都是自定义配置的项目，各自作为独立 Git 仓库，登记在主仓库的 `repos/config.tsv` 中。

`dotf-cli` 不仅管理主仓库，也管理清单中的其他独立配置仓库；`Ly1to-dotfiles` 只是当前实例默认使用的主仓库。依赖安装采用“CLI 提供安装能力，主仓库提供包清单”的方式。

`dotf-cli` 对仓库的管理范围：

- 主仓库：提供全部自定义子命令，并支持透传 git 命令。
- 独立仓库：通过 `dotf repos` / `dotf repo ...` 查看和维护清单、查看状态、向指定仓库透传 git 命令，并通过 `dotf sync` 批量 clone / fast-forward。
- `dotf doctor` 同时扫描主仓库和清单中已有独立仓库的敏感文件。

## 声明文件目录

```text
$DOTFILES_HOME/.config/dotfiles/
├── repos/
│   └── config.tsv          # 独立仓库清单
├── packages/
│   ├── base.txt            # restore 自动安装的基础包
│   └── *.txt               # restore 时可选的包列表
└── excludes/
    └── paths.txt           # 禁止主仓库跟踪的路径
```

`$DOTFILES_REPO/info/exclude` 是主仓库内部的运行时规则文件，不作为声明文件跟踪。

## 现状确认

- `~/Projects/dotf` 目前是空目录。
- `~/.dotfiles`、`~/.config/dotfiles` 都还不存在。
- `~/.config/nvim` 已经是独立的 Git 仓库，remote 为 `git@github.com:Ly1to/lazy.nvim-config.git`；当前 `lua/plugins/conform.lua` 有未提交修改，后续不会随意改动它。
- `~/.config/mpv` 不存在，`~/.config/yazi` 目前也没有配置文件。
- Node 26、pnpm 12、zsh 5.9、git 2.98 都可用。

## `dotf-cli` 项目结构

```text
dotf/
├── package.json          # name: dotf-cli, type: module, bin: dotf -> dist/cli.js
├── tsconfig.json
├── src/
│   ├── cli.ts            # 参数分派、帮助、版本
│   ├── env.ts            # DOTFILES_REPO / DOTFILES_HOME / config.tsv 路径
│   ├── git.ts            # 统一封装 git --git-dir --work-tree
│   ├── config.ts         # config.tsv 解析、校验、原子写回
│   └── commands/
│       ├── init.ts
│       ├── exclude.ts
│       ├── repos.ts
│       ├── sync.ts
│       ├── deps.ts       # 按清单安装系统包
│       ├── doctor.ts
│       └── completion.ts
├── completions/_dotf.zsh # 可选，和 completion 输出共用
└── tests/
```

- 构建使用 `tsc`，产物为 `dist/cli.js`，并带有 shebang。
- 运行时尽量不依赖第三方库，只使用 Node 内置模块；开发依赖为 `typescript`，测试可使用 Node 内置 test 或 vitest。
- `package.json` 声明 `bin.dotf`，开发阶段执行 `pnpm build && pnpm link --global`。

## 子命令行为约定

### 主仓库 git 透传（当前已实现）

- 不带参数时等价于 `dotf status`，即对主仓库执行本地 `git status`。
- 第一参数命中自定义子命令（`init`、`status` URL、`import`、`restore`、`deps`、`help`、`--help`、`--version`）则由 CLI 处理。
- 其余只允许白名单内的 git 子命令透传：

  ```text
  add, checkout, commit, diff, fetch, log, mv, pull, push, reset, rm, show, status
  ```

  透传时执行：

  ```bash
  git --git-dir="$DOTFILES_REPO" --work-tree="$DOTFILES_HOME" "$@"
  ```

  不在白名单内的命令直接报错并返回退出码 2，不调用 git。

- git 子进程沿用调用时的当前工作目录，相对路径按当前目录解析；例如在 `~/.config/yazi` 中执行 `dotf add yazi.toml` 会添加 `.config/yazi/yazi.toml`。
- 透传 git 的退出码和信号；主仓库不存在时给出明确提示并建议先 `dotf restore <url>`。
- `dotf status` 不带额外参数时作用于本地主仓库；传入单个 GitHub SSH URL 时保留远端状态查询。

### `status <url>`（当前已实现的最小功能）

- 接受 GitHub SSH 形式的 dotfiles 仓库地址，例如 `git@github.com:Ly1to/Ly1to-dotfiles.git`，也支持 `ssh://git@github.com/...`。
- 不 clone，通过 `git ls-remote --symref <url> HEAD` 查询远端。
- 输出 `repository`、`status`、`branch`、`head`：
  - `ok`：仓库可访问且有 HEAD 提交；
  - `empty`：仓库可访问但还没有提交；
  - `unreachable`：SSH 认证失败、仓库不存在或网络不可达，返回非零退出码。
- 地址校验失败属于用法错误，返回退出码 2。

### `import <url> [--path <path>]`（当前已实现）

- 只处理独立配置仓库；主 dotfiles 仓库（bare + work-tree）走单独的恢复流程。
- 先规范化 URL，并与 `$DOTFILES_HOME/.config/dotfiles/repos/config.tsv` 中的记录比较；命中则使用清单里的 `path`。
- 未命中时使用 `--path`；未提供则交互询问相对 `$HOME` 的路径；非交互且无路径时报错。
- `--path` 与清单路径不一致时报错。
- 目标为文件、非空目录或不同 Git 仓库时，询问是否备份，默认 `N`；取消时不修改任何文件。
- 备份到 `$DOTFILES_HOME/.dotfiles-backup/<timestamp>/<path>`。
- 先 clone 到目标父目录下的临时目录，成功后再备份并替换，失败自动清理临时目录。
- 目标已是同一仓库（remote 规范化后相同）时报告 `already-imported`，不重复克隆。
- 导入成功后若清单未登记，询问是否写入 `config.tsv`（默认 `N`），确认后追加 `name<TAB>url<TAB>path`。

### `restore <url>`（当前已实现）

- 用于导入主 dotfiles 仓库，采用 bare repo + `work-tree=$DOTFILES_HOME`。
- 目标 bare 仓库路径为 `$DOTFILES_REPO`（默认 `$DOTFILES_HOME/.dotfiles`）。
- 先检查目标路径：不存在或为空目录则继续；已是同一仓库则报告 `already-imported`；已存在且不是同一仓库则拒绝覆盖。
- 先 clone `--bare` 到临时目录，设置 `status.showUntrackedFiles=no`，写入 `info/exclude`（主仓库目录、备份目录和 `.gitconfig`）。
- 读取远端 HEAD 跟踪文件列表，检查 `$DOTFILES_HOME` 中已有同名文件：
  - 发现冲突时列出文件并询问是否备份到 `$DOTFILES_HOME/.dotfiles-backup/<timestamp>/`，默认 `N`；
  - 拒绝时不修改任何文件；
  - 确认后备份冲突文件，再 checkout 到 `$DOTFILES_HOME`。
- 空仓库也可正常导入，不执行 checkout，报告 0 个文件。
- 导入成功后，如果 `$DOTFILES_HOME/.config/dotfiles/packages/base.txt` 存在，自动执行与 `dotf deps` 相同的安装流程；文件不存在或为空则跳过。
- 同时扫描`packages/` 目录下其他 `*.txt`（直接子文件、非递归、排除 `base.txt`）作为可选包清单：
  - 交互式 TTY 下逐个展示并询问 `[y/N]`，默认拒绝；
  - 非交互环境默认跳过所有可选文件；
  - 多个被选中的文件合并去重后一次执行 pacman；
  - 格式错误或空的可选文件跳过并提示。
- 提供 `--no-deps` 显式跳过自动依赖安装（包括 `base.txt` 和可选文件）；`already-imported` 和非 `imported` 状态不会触发依赖安装。
- checkout 或移动失败时尽量删除新写入的跟踪文件并回滚备份。

### `user [<name> <email>]`（当前已实现）

- 无参数：查看全局 `user.name` / `user.email`。
- 两个参数：通过 `git config --global --replace-all` 写入全局身份。
- 不把身份保存到主仓库或独立文件。
- `restore` 成功后检查全局身份，缺失时只输出提示，不自动设置、不询问。
- 保护 `.gitconfig`：`init` / `restore` 的 `info/exclude` 包含 `/.gitconfig`；`dotf add` 显式或通过 `-f`/宽泛 pathspec 尝试跟踪 `.gitconfig` 时拒绝，并将已暂存的 `.gitconfig` 移出 index。

### 环境与配置

- `DOTFILES_REPO` 默认 `~/.dotfiles`，`DOTFILES_HOME` 默认 `~`。
- 路径统一规范为绝对路径；配置清单固定为 `$DOTFILES_HOME/.config/dotfiles/repos/config.tsv`。
- TSV 解析忽略空行和 `#` 注释，严格校验每行 3 列；`path` 必须限制在 `DOTFILES_HOME` 内。
- `repo add/rm` 写回时保留注释和原始顺序，采用临时文件 + rename 的原子写入。

### `init`（当前已实现）

- 创建 bare repo，并显式把 `HEAD` 指向 `refs/heads/main`。
- 设置本地配置 `status.showUntrackedFiles=no`。
- 创建 `info/exclude`，写入主仓库目录和备份目录（均相对于 `$DOTFILES_HOME`）。
- 允许目标不存在或为已存在的空目录。
- 目标已是 bare repo 时报告 `already-initialized`，保留现有内容并确保配置和 exclude 项存在。
- 目标是非空非 Git 目录或非 bare 仓库时报错拒绝覆盖。
- 不自动 commit。

### `exclude <path...>`（当前已实现）

- 不单独使用 `adopt`；安全校验合并到 `dotf add`。
- 将规范化后的相对路径写入 `$DOTFILES_HOME/.config/dotfiles/excludes/paths.txt`，保留注释和顺序，去重。
- 同时同步到 `$DOTFILES_REPO/info/exclude`：
  - 目录追加末尾 `/`；
  - 与内置的 `/.gitconfig`、主仓库目录、备份目录规则合并。
- 拒绝主仓库不存在时执行。
- 拒绝越出 `DOTFILES_HOME` 的路径。
- 拒绝排除 `$DOTFILES_HOME/.config/dotfiles` 自身及其内容。
- 若路径已经被跟踪，只警告，不自动取消跟踪。
- 同步时机：`init` / `restore` 会在 checkout 后重新同步 `paths.txt` 到 `info/exclude`。

### `add` 的安全保护（当前已实现）

- 硬编码拒绝 `.gitconfig`。
- 读取 `excludes/paths.txt`，拒绝等于或位于排除路径下的路径。
- 通过 `git check-ignore --no-index` 检查 `info/exclude` 规则，`-f` 也不能绕过。
- 拒绝显式指向嵌套独立 Git 仓库的路径。
- 拒绝指向 `$DOTFILES_HOME` 或更高层的宽泛 pathspec。
- `git add` 后对比新增 index 文件，如果仍有被排除文件（如 glob 或宽泛 pathspec 绕过），自动从 index 移出并返回非零。

### `repos` 与 `repo`（当前已实现）

- `repos`：列出 `config.tsv` 中的 name、url、path。
- `repos scan [--write]`：
  - 只扫描 `$DOTFILES_HOME/.config` 的直接子目录，不递归；
  - 直接子目录包含 `.git` 才视为独立仓库；
  - 读取 `origin`，缺失则标记 skipped；
  - 输出 `new / existing / conflict / skipped`；
  - 默认只预览，`--write` 写入；TTY 交互下未带 `--write` 时询问 `[y/N]`，默认拒绝；
  - 保留现有清单和注释，只追加新条目，不删除本地不存在的条目。
- `repo add <name> <url> <path>`：
  - 校验 name 唯一且合法，拒绝保留名 `add` / `rm`；
  - 校验 URL 唯一，不包含 Tab/换行；
  - path 必须在 `$DOTFILES_HOME` 内，拒绝主仓库和备份目录等保留路径；
  - 保存为相对路径，允许路径暂时不存在；存在但不是 Git 仓库时给出警告；
  - 原子追加，保留注释和顺序。
- `repo rm <name...>`：
  - 删除指定名称的清单条目，不存在时明确报错；
  - 保留其他条目和注释；
  - 只修改 `config.tsv`，不删除本地目录或远程仓库。
- 待实现：`repo <name> <git-args...>` 透传独立仓库 git 命令。

### `sync`

1. 主仓库存在性检查；若主仓库有提交但 index/worktree 缺失文件，只恢复缺失的已跟踪文件，不覆盖本地已有修改。
2. 读取 `config.tsv`，逐个处理独立仓库：
   - 目录不存在或不是 Git 仓库：创建父目录后执行 `git clone`；
   - 已是 Git 仓库：执行 fetch，然后只做 fast-forward 更新；
   - 有本地修改、分叉、无 upstream 或 detached HEAD：记录失败但不覆盖。
3. 单个仓库失败不影响其他仓库，最后汇总并返回非零退出码。

hybrid bare + work-tree 模式有一个细节：第一次 clone 后 `dotf checkout` 能恢复文件，但之后文件被删时，不带参数的 `git checkout` 基本只是空操作。因此 `sync` 不能简单复用 README 里启动恢复用的 `checkout`，需要单独实现“仅恢复缺失文件”。

### `deps <file> [--dry-run]`（当前已实现）

从用户指定的纯文本包清单安装系统依赖，当前只支持 Arch Linux 的 pacman。

清单格式（每行一个包，支持 `#` 注释和空行，自动去重）：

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

- 包名通过白名单校验，拒绝 `-` 开头及非法字符，避免命令注入。
- 通过 `pacman -Qq` 判断已安装包，只安装缺失项。
- 使用参数数组调用外部命令，不拼接 shell。
- 非 root 用户执行 `sudo pacman -S --needed <pkgs>`；root 直接执行 `pacman -S --needed <pkgs>`。
- 不增加额外的确认提示，由 pacman 自身负责交互确认。
- `--dry-run` 只输出缺失项和将执行的命令，不修改系统。
- 如果 `pacman` 不存在则明确报错；暂不支持 AUR 包（例如 `zinit`）和其他发行版包管理器。
- 清单文件由用户显式传入；典型位置是 `Ly1to-dotfiles` 跟踪的 `$DOTFILES_HOME/.config/dotfiles/packages/base.txt` 及其他可选 `*.txt`。

### `doctor`

- 扫描主仓库以及清单中已有的独立仓库的 `git ls-files`。
- 检查 `.ssh/`、各类 history、`.cache/`、`.local/share/`、chromium 配置、`.env`、`*.pem`、`id_rsa`、`id_ed25519`、token/key/credentials 等敏感项。
- 同时检查主仓库是否存在、清单能否解析、`showUntrackedFiles` 等基本状态。
- 可根据 `base.txt` 报告缺失的系统依赖，但默认不安装。
- 发现问题逐条输出并返回非零；无问题时给出简短通过信息。

### 其他

- 不带参数等价于 `status`。
- 第一参数命中自定义子命令则由 CLI 处理；否则原样透传给 git，并传递退出码和信号。
- 提供 `help`、`help <cmd>`；`--help`、`--version` 由 CLI 自己处理。
- `completion zsh` 输出静态补全脚本，支持子命令补全、按 `$HOME` 完成路径，并可附带一个 `_dotf` 文件用于安装。
- 不要在 `~/.zshrc` 里再定义 `dotf()` 函数，否则会遮蔽 pnpm 安装的 CLI。补全接入时，需要把 `fpath` 的设置放在 `compinit` 之前。

## 待确认

1. `dotf` 是否是最合适的子命令名（如 `dotf deps`）？
2. 这次范围是只实现并测试 `dotf-cli`，还是实现完成后顺便初始化本机 `Ly1to-dotfiles`、登记 nvim 等配置？倾向于先只实现 CLI，不碰实际 dotfiles 和 nvim 仓库。
3. 测试方案偏好 vitest，还是 Node 内置 `node:test`？后者依赖更少。
