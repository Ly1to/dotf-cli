# dotf 设计

本文档记录 `dotf-cli` 的整体设计：仓库模型、声明文件布局、关键设计决策、未实现功能的设计以及非目标。

- 命令用法：[commands.md](commands.md)
- 特性目的与状态：[features.md](features.md)
- 依赖说明：[dependencies.md](dependencies.md)
- 包列表格式：[package-list-format.md](package-list-format.md)

## 仓库模型

整体涉及三类仓库：

1. **`dotf-cli`**（本仓库）：通用 CLI 工具，安装后提供 `dotf` 命令。
   - 只包含通用实现、测试和文档，不包含个人 dotfiles。
   - 不硬编码个人用户名、GitHub 地址或具体配置列表。
2. **主 dotfiles 仓库**：例如 `Ly1to-dotfiles`。
   - 本机以 **bare repo + `work-tree=$DOTFILES_HOME`** 使用，bare 仓库默认位于 `$DOTFILES_HOME/.dotfiles`。
   - 跟踪零散配置（`.zshrc`、`.config/yazi`、`.local/bin` 等），以及 `~/.config/dotfiles/` 下的声明文件。
   - 不包含 `dotf-cli` 源码。
3. **独立配置仓库**：例如 `nvim`、`mpv` 等整个目录都是独立 Git 项目，登记在主仓库的 `repos/config.tsv` 中。

`dotf-cli` 同时管理主仓库和清单中的独立仓库；主仓库只是“其中一个特殊实例”。依赖安装遵循“**CLI 提供能力，主仓库提供包清单**”的分工。

### 为什么使用 bare + work-tree

- 直接以 `$HOME` 为工作区，不需要软链接或复制，配置文件原地生效。
- 仓库元数据不放在 `$HOME/.git`，避免与 `$HOME` 下其他仓库冲突。
- 代价是需要显式设置 `status.showUntrackedFiles=no`、`info/exclude`，并需要防呆，避免宽泛 `add` 把整个 `$HOME` 纳入跟踪；这些是 `init` / `restore` / `add` 保护存在的原因。

## 声明文件布局

主仓库跟踪以下声明文件；路径集中由 `src/layout.ts` 管理：

```text
$DOTFILES_HOME/.config/dotfiles/
├── repos/
│   └── config.tsv          # 独立仓库清单：name<TAB>url<TAB>path
├── packages/
│   ├── base.txt            # restore 自动安装的基础包
│   └── *.txt               # restore 可选包清单
└── excludes/
    ├── paths.txt           # 默认受保护路径清单
    └── *.txt               # 其他受保护路径清单（合并生效）
```

- `config.tsv`：TSV，忽略空行和 `#` 注释，严格 3 列，`path` 必须在 `DOTFILES_HOME` 内。写回使用临时文件 + rename 原子替换，并保留原注释与顺序。
- `packages/*.txt`：纯文本包清单，语法见 [package-list-format.md](package-list-format.md)。
- `excludes/*.txt`：受保护路径清单，读取该目录下所有直接子文件 `*.txt`（忽略隐藏文件、子目录和非 `.txt` 文件，按文件名排序），合并后去重并保留注释和顺序。`dotf exclude` 默认写入 `paths.txt`，可通过 `--file <name.txt>` 写入其他文件。
- `$DOTFILES_REPO/info/exclude` 是主仓库内部的**运行时**规则文件，**不作为声明文件跟踪**；它由内置规则（`.gitconfig`、主仓库目录、备份目录）加上 `excludes/*.txt` 中的路径派生而来，同步入口见 `src/main-repo-config.ts`。

为什么同时需要 `excludes/*.txt` 和 `info/exclude`：`info/exclude` 位于 bare 仓库内、不被版本跟踪，换机后不会自动存在；`excludes/*.txt` 随主仓库分发，在 `init`、`restore`、`exclude` 时重新生成 `info/exclude`，两者共同成为 `dotf add` 的安全校验依据。

`repos/config.tsv` 中登记的独立仓库路径由 `dotf add` 直接读取清单并自动拒绝（包括宽泛 pathspec 误暂存后的清理），不需要在 `excludes/*.txt` 中重复声明；`excludes/*.txt` 用于其他不属于独立仓库的受保护路径。

## 项目结构

```text
dotf/
├── package.json          # name: dotf-cli, type: module, bin: dotf -> dist/cli.js
├── tsconfig.json
├── scripts/postbuild.mjs # 为 dist/cli.js 设置可执行位
├── src/
│   ├── cli.ts            # 参数分派、帮助、版本
│   ├── env.ts            # DOTFILES_HOME / DOTFILES_REPO / 目标路径解析
│   ├── layout.ts         # 声明文件路径
│   ├── git.ts / command.ts / main-repo.ts # 外部命令与主仓库 git 封装
│   ├── init.ts / restore-main.ts / restore-deps.ts
│   ├── import-repo.ts    # 独立仓库导入
│   ├── sync.ts           # 主仓库与独立仓库同步
│   ├── repo-git.ts       # 独立仓库 git 透传
│   ├── repos.ts / config.ts / exclude.ts / add-guard.ts
│   ├── deps.ts           # 包清单解析与 pacman 安装
│   ├── remote-status.ts / repo-url.ts / user.ts / backup.ts / prompt.ts
├── test/                 # node:test 测试
└── docs/
```

- 运行时只使用 Node 内置模块，不引入第三方运行依赖。
- 构建用 `tsc`，产物为 `dist/cli.js`；文档与依赖见 [dependencies.md](dependencies.md)。

## 关键设计决策

### 主仓库 Git 透传使用白名单

不把任意参数直接交给 `git`，只允许固定白名单（见 [commands.md](commands.md#主仓库管理)）。原因：主仓库的 `work-tree` 是 `$HOME`，误用 `checkout`、`clean`、`remote` 等命令风险极高；拒绝时返回退出码 2，且不调用 git。

独立仓库透传（`dotf repo <name> <git-cmd>`）复用同一白名单，只是把 git 进程的工作目录设为清单中记录的仓库路径；仓库未登记或本地不存在时不调用 git。

### `.gitconfig` 永不入库

全局 git 身份属于机器环境，写入仓库容易泄漏邮箱或令牌。处理方式是多层防护：`info/exclude` 内置 `/.gitconfig`、`dotf add` 硬编码拒绝（含 `-f` 和 glob）、误暂存自动移出 index。`dotf user` 只操作全局配置。

### 所有覆盖操作先 clone 到临时目录、先备份后替换

`restore` 与 `import` 都先在目标父目录创建临时目录完成 clone，再检测冲突并询问备份（默认 `N`），成功后才移动到位；中途失败会清理临时文件并回滚备份。原因：这是唯一会直接改动 `$HOME` 的操作，必须保证取消或失败时不留下半成品。

### 交互默认保守

所有确认提示默认 `N`；非交互（非 TTY）环境下默认拒绝或跳过可选步骤。`restore` 自动安装的只有 `base.txt`，其他 `*.txt` 必须在 TTY 下显式确认。原因：CLI 可能被脚本或管道调用，默认值必须是安全的一侧。

### 外部命令不使用 shell

所有外部调用通过 `spawnSync` 传参数数组，不拼接 shell 字符串；包名和路径都有白名单或范围校验。原因：避免命令注入，并让错误处理依赖退出码而非文本解析。

### 清单驱动、可重建

本机需要的独立仓库、系统包、受保护路径都以文本声明文件随主仓库分发，CLI 只负责解释和执行这些声明。这样换机流程可以收敛为 `restore`（主仓库 + 基础包）+ 清单驱动的 `import` / `deps`，日常更新由 `sync` 批量完成。

### 同步策略（`sync`）

- 主仓库与独立仓库统一按 **干净且仅落后远端 → fetch + fast-forward** 处理；本地干净是前提。
- 本地有修改、分叉、无 upstream 或 detached HEAD 时报告失败，不覆盖、不自动 merge/rebase。原因：主仓库的 work-tree 是 `$HOME`，合并冲突会把冲突标记直接写入真实配置文件（甚至 `.gitconfig`），批量非交互同步也没有能力安全解决冲突。
- 主仓库额外负责恢复缺失的已跟踪文件，且只恢复缺失文件，不碰已有本地文件。
- 单个仓库失败不影响其他仓库，最后汇总并返回非零退出码。
- 后续如需合并/变基，应作为显式选项（如 `dotf sync --merge` 或 `--strategy <ff-only|merge|rebase>`），默认保持 `--ff-only`。
- 实现见 `src/sync.ts`，用法见 [commands.md](commands.md#同步更新)。

### 状态与文档分工

- `commands.md` 只写命令怎么用；
- `features.md` 记录特性目的与实现状态；
- 本文件只记录架构、决策以及未实现功能的设计。

新功能实现后只需在 `features.md` 更新状态，设计决策变更才更新本文件。

## 未实现功能的设计

以下功能尚未实现，这里记录设计意图与边界条件；状态见 [features.md](features.md)。

### 健康检查 doctor

- 扫描主仓库及清单中已有独立仓库的 `git ls-files`。
- 检查敏感项：`.ssh/`、各类 history、`.cache/`、`.local/share/`、chromium 配置、`.env`、`*.pem`、`id_rsa`、`id_ed25519`、token/key/credentials 等。
- 检查基础状态：主仓库是否存在、`config.tsv` 是否可解析、`status.showUntrackedFiles` 是否正确。
- 可根据 `base.txt` 报告缺失系统依赖，但默认不安装。
- 发现问题逐条输出并返回非零；无问题时输出简短通过信息。

### 补全

- `dotf completion zsh` 输出静态补全脚本，支持子命令补全和按 `$HOME` 完成的路径，并可附带 `_dotf` 文件用于安装。
- 接入补全时把 `fpath` 设置放在 `compinit` 之前；不要在 `~/.zshrc` 里定义 `dotf()` 函数，否则会遮蔽安装的 CLI。

### 分发路线

当前基线是源码安装：用户克隆仓库后执行 `pnpm install && pnpm build && pnpm add --global .`，需要 git、Node ≥ 20、pnpm 和网络来获取开发依赖。以下三条路线值得实现，用于降低安装门槛：

1. **GitHub Release 预构建 tarball**
   - 由本地或 CI 执行 `pnpm pack` 生成 `dotf-cli-<version>.tgz`，作为 GitHub Release 附件。
   - 用户下载后执行 `pnpm add -g ./dotf-cli-<version>.tgz`，无需本地构建。
   - 不依赖 pnpm registry，适合自托管发布。
2. **npm registry 发布**
   - 发布包名 `dotf-cli`，用户执行 `pnpm add -g dotf-cli`。
   - 发布前需要保证 tarball 包含构建产物（`dist/` 当前被 gitignore，`files` 仅含 `dist`），通过 `prepack` / `prepare` 脚本或 CI 构建解决。
3. **AUR PKGBUILD**
   - 包名 `dotf-cli`，用户通过 `yay -S dotf-cli` 安装。
   - PKGBUILD 可从源码构建，也可引用 GitHub Release 的预构建 tarball。

共同前置：版本号已从 `package.json` 单一来源读取，LICENSE 已为 MIT；每个版本打 `vX.Y.Z` tag 并编写 release notes；发布前必须通过 `pnpm test` 和打包产物校验。

不优先支持 `pnpm add -g git+<url>`：它需要在安装阶段执行构建，要求用户具备开发依赖、可用的 pnpm 版本，并处理 pnpm 10+ 对依赖构建脚本的默认限制，安装失败时排查也更复杂。

### 依赖管理扩展

- AUR 支持（`yay` / `paru`，例如 `zinit`）。
- 其他发行版包管理器（如 Fedora `dnf`）。
- 清单分组/可选依赖语法（当前仅支持纯文本 pacman 包列表）。
- `dotf deps --yes` 或非交互模式（如需要）。

## 非目标与限制

- **仅支持 Arch Linux 的 pacman** 安装系统包；不支持的 pacman 环境明确报错，不做静默降级。
- **不支持 AUR**（尚未实现，不在当前范围内）。
- **不支持 Windows**：依赖 `$HOME`、`~/` 展开和 POSIX 路径语义。
- **不内建 dotfiles 内容**：本工具只实现通用管理能力，不硬编码个人配置。
- **运行时保持零第三方依赖**，仅使用 Node 内置模块。
