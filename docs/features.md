# dotf 特性

本文档说明 `dotf` 各项特性**为什么存在**以及**当前状态**。命令用法见 [commands.md](commands.md)，实现设计见 [design.md](design.md)。

状态标记：`[x]` 已实现，`[ ]` 未实现。

## 已实现特性

### 主仓库初始化（`dotf init`）

- **目的**：在一台机器上从零建立主 dotfiles 仓库，采用 bare + `work-tree=$HOME`，不需要软链接，也不让仓库自身污染 `$HOME`。
- **状态**：`[x]`
- **说明**：固定 `HEAD=main`、`status.showUntrackedFiles=no`，写入内置 `info/exclude`（主仓库目录、备份目录、`.gitconfig`、受保护路径）；重复执行幂等；不自动提交。
- 命令详见 [commands.md](commands.md#主仓库管理)。

### 主仓库 Git 透传

- **目的**：用 `dotf <git-cmd>` 直接以主仓库上下文操作配置，同时避免误用任意 git 子命令或危险 pathspec。
- **状态**：`[x]`
- **说明**：只允许白名单内的 git 子命令；相对路径按当前工作目录解析；透传 git 退出码；主仓库不存在时提示先 `restore`。
- 允许的命令列表见 [commands.md](commands.md#主仓库管理)。

### Git 身份管理（`dotf user`）

- **目的**：全局 git 身份属于机器环境而不是配置内容，不应随 dotfiles 分发，也不应泄漏进仓库。
- **状态**：`[x]`
- **说明**：查看或写入全局 `user.name` / `user.email`；`init` / `restore` 将 `.gitconfig` 写入 `info/exclude`；`dotf add` 拒绝跟踪 `.gitconfig`，包括 `-f` 和宽泛 pathspec；`restore` 末尾在身份缺失时给出提示。

### 受保护路径排除（`dotf exclude`）

- **目的**：由独立仓库管理的目录（如 `.config/nvim`）或本地敏感目录不应被主仓库跟踪，并且要防止宽泛 `add` 误纳入。
- **状态**：`[x]`
- **说明**：路径写入声明文件 `excludes/*.txt`（默认 `paths.txt`，`--file <name.txt>` 可指定其他文件，目录下所有 `*.txt` 合并去重）并同步到 `info/exclude`；`dotf add` 依据两者强制拒绝，误暂存会自动移出 index；已被跟踪的路径仅警告，不自动取消跟踪。已在 `repos/config.tsv` 登记的独立仓库路径由 `dotf add` 自动拒绝，无需再写入 `excludes/*.txt`。
- 声明文件布局见 [design.md](design.md#声明文件布局)。

### 远端仓库状态查询（`dotf status <url>`）

- **目的**：在新机器恢复配置前先确认远端存在且可访问，避免盲目 clone 失败。
- **状态**：`[x]`
- **说明**：不 clone，用 `git ls-remote --symref` 查询；输出 `ok` / `empty` / `unreachable`；非交互安全（关闭终端提示、带超时）。

### 主仓库恢复（`dotf restore`）

- **目的**：一条命令在新机器上恢复主仓库及基础系统依赖，且在覆盖本地文件前提供保护。
- **状态**：`[x]`
- **说明**：bare clone 到临时目录，检查冲突并支持备份到 `$DOTFILES_HOME/.dotfiles-backup/<timestamp>/`（默认不备份），成功后再移动到位；支持空远端仓库和 `already-imported` 幂等；失败时回滚；成功后同步受保护路径并安装 `packages/base.txt`（交互式 TTY 下可选其他 `*.txt`，`--no-deps` 跳过全部）。

### 独立配置仓库导入（`dotf import`）

- **目的**：整目录独立仓库（如 nvim 配置）独立维护与版本化，同时能一键部署到 `$HOME` 的固定位置。
- **状态**：`[x]`
- **说明**：优先使用清单中登记的路径，其次 `--path`，否则交互询问；冲突时备份/取消；已登记同源仓库幂等；导入未登记仓库后可选择写入清单（默认不写入）。

### 独立仓库清单管理（`dotf repos` / `dotf repo`）

- **目的**：用可跟踪的声明文件描述“这台机器还需要哪些独立配置仓库”，便于重建和批量管理，避免手工记录。
- **状态**：`[x]`（清单查看、扫描登记、手动增删）
- **说明**：`repos scan` 只扫描 `$DOTFILES_HOME/.config` 直接子目录，报告 `new / existing / conflict / skipped`，默认预览；增删保持清单注释与顺序，采用原子写入；不删除本地目录或远端仓库。
- 清单格式与路径见 [design.md](design.md#声明文件布局)。

### 系统包清单安装（`dotf deps`）

- **目的**：系统包依赖随 dotfiles 一起声明，机器之间可复用；恢复主仓库后能自动补齐缺失包。
- **状态**：`[x]`（仅 Arch Linux / pacman）
- **说明**：纯文本包列表，按行解析、校验包名、去重；用 `pacman -Qq` 比对后仅安装缺失包；支持 `--dry-run`；不额外弹确认，由 pacman 负责。
- 文件格式见 [package-list-format.md](package-list-format.md)。

### 独立仓库 Git 透传（`dotf repo <name> <git-cmd>`）

- **目的**：像操作主仓库一样对登记的单仓库执行 `add` / `commit` / `push` 等操作，无需手动 `cd` 和记住路径。
- **状态**：`[x]`
- **说明**：命令在清单记录的目标目录内执行，复用主仓库 git 命令白名单，退出码透传；仓库未登记或本地不可用时给出提示（建议 `sync` / `import`）。
- 命令见 [commands.md](commands.md#独立仓库清单)。

### 同步更新（`dotf sync`）

- **目的**：日常更新所有配置到远端最新状态，不覆盖本地修改，也不把合并冲突写入真实配置文件。
- **状态**：`[x]`
- **说明**：主仓库先恢复缺失的已跟踪文件（不碰已有文件），有 origin 时 fetch + fast-forward；清单中的独立仓库不存在则 clone，已存在则 fetch + fast-forward；本地修改、分叉、无 upstream、detached HEAD 均报告失败并跳过，单个失败不影响其他仓库。
- 命令见 [commands.md](commands.md#同步更新)，策略说明见 [design.md](design.md#同步策略)。

### 声明文件目录布局

- **目的**：所有“本机需要哪些仓库/包/排除路径”的声明集中在 `$DOTFILES_HOME/.config/dotfiles/`，由主仓库跟踪，使配置可迁移。
- **状态**：`[x]`
- **说明**：`repos/config.tsv`、`packages/*.txt`、`excludes/paths.txt` 各有单一职责；路径集中由 `src/layout.ts` 管理。
- 目录结构见 [design.md](design.md#声明文件布局)。

### 自动化测试

- **目的**：保证备份、回滚、幂等、路径校验等安全逻辑在重构时不退化。
- **状态**：`[x]`
- **说明**：使用 Node 内置 `node:test` 与临时目录测试，覆盖 `init`、主仓库透传、独立仓库透传、`status`、`import`、`restore`、`sync`、`deps`、`repos`、`exclude`、`user`。

## 未实现特性

### 清单状态展示

- **目的**：一眼看出清单中的独立仓库在本地是否存在、是否 dirty，便于判断需要导入还是同步。
- **状态**：`[ ]`
- **计划**：`dotf repos` 展示存在性、分支和 dirty 状态；`repos scan` 提供更细的冲突处理选项。

### 健康检查（`dotf doctor`）

- **目的**：检查敏感文件是否被误跟踪，以及基础环境配置是否健康。
- **状态**：`[ ]`
- **计划**：扫描主仓库和独立仓库已跟踪文件，检测敏感项并检查基础状态；流程与边界条件见 [design.md](design.md#健康检查-doctor)。

### 主仓库初始化远端（`dotf init --remote`）

- **目的**：`init` 之后一步关联远端并推送，减少从零开始时的手工 git 操作。
- **状态**：`[ ]`
- **计划**：`dotf init --remote <url>` 或等价方式，评估是否与 `restore` 合并。

### 排除清单管理扩展

- **目的**：查看和移除已记录的受保护路径，不必手动编辑 `paths.txt`。
- **状态**：`[ ]`
- **计划**：`dotf exclude --list` / `--rm`（可选扩展）。

### Shell 补全

- **目的**：降低子命令和路径的记忆成本。
- **状态**：`[ ]`
- **计划**：`dotf completion zsh` 及包内 `_dotf` 补全文件，见 [design.md](design.md#补全)。

### 依赖管理扩展

- **目的**：支持非 Arch 系统、AUR 包以及分组/可选依赖清单。
- **状态**：`[ ]`
- **计划**：AUR（`yay` / `paru`）、其他发行版包管理器、清单分组语法、`deps --yes` 非交互模式。

### 分发

- **目的**：降低安装门槛，让用户不必自行克隆、安装依赖并编译。
- **状态**：`[ ]`（当前可用方式仍为源码克隆 + `pnpm build` + `pnpm add --global .`）
- **计划**：实现三条分发路线：
  1. GitHub Release 预构建 tarball（`dotf-cli-<version>.tgz`，用户下载后直接安装）
  2. npm registry 发布（`pnpm add -g dotf-cli`）
  3. AUR `PKGBUILD`（包名 `dotf-cli`，`yay -S dotf-cli`）
- **说明**：不优先支持 `pnpm add -g git+<url>` 直接源码安装（需要用户解析开发依赖并处理 pnpm 构建脚本许可，体验复杂）；具体设计见 [design.md](design.md#分发路线)。

### 其他

- **目的**：完善使用体验与文档。
- **状态**：`[ ]`
- **计划**：`dotf help <cmd>` 子命令帮助；`dotf status` 本地/远端参数规则进一步整理。
