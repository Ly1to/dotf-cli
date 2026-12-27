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
    └── paths.txt           # 禁止主仓库跟踪的路径
```

- `config.tsv`：TSV，忽略空行和 `#` 注释，严格 3 列，`path` 必须在 `DOTFILES_HOME` 内。写回使用临时文件 + rename 原子替换，并保留原注释与顺序。
- `packages/*.txt`：纯文本包清单，语法见 [package-list-format.md](package-list-format.md)。
- `excludes/paths.txt`：受保护路径清单，去重并保留注释和顺序。
- `$DOTFILES_REPO/info/exclude` 是主仓库内部的**运行时**规则文件，**不作为声明文件跟踪**；它由内置规则（`.gitconfig`、主仓库目录、备份目录）加上 `paths.txt` 派生而来，同步入口见 `src/main-repo-config.ts`。

为什么同时需要 `paths.txt` 和 `info/exclude`：`info/exclude` 位于 bare 仓库内、不被版本跟踪，换机后不会自动存在；`paths.txt` 随主仓库分发，在 `init`、`restore`、`exclude` 时重新生成 `info/exclude`，两者共同成为 `dotf add` 的安全校验依据。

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

### `.gitconfig` 永不入库

全局 git 身份属于机器环境，写入仓库容易泄漏邮箱或令牌。处理方式是多层防护：`info/exclude` 内置 `/.gitconfig`、`dotf add` 硬编码拒绝（含 `-f` 和 glob）、误暂存自动移出 index。`dotf user` 只操作全局配置。

### 所有覆盖操作先 clone 到临时目录、先备份后替换

`restore` 与 `import` 都先在目标父目录创建临时目录完成 clone，再检测冲突并询问备份（默认 `N`），成功后才移动到位；中途失败会清理临时文件并回滚备份。原因：这是唯一会直接改动 `$HOME` 的操作，必须保证取消或失败时不留下半成品。

### 交互默认保守

所有确认提示默认 `N`；非交互（非 TTY）环境下默认拒绝或跳过可选步骤。`restore` 自动安装的只有 `base.txt`，其他 `*.txt` 必须在 TTY 下显式确认。原因：CLI 可能被脚本或管道调用，默认值必须是安全的一侧。

### 外部命令不使用 shell

所有外部调用通过 `spawnSync` 传参数数组，不拼接 shell 字符串；包名和路径都有白名单或范围校验。原因：避免命令注入，并让错误处理依赖退出码而非文本解析。

### 清单驱动、可重建

本机需要的独立仓库、系统包、受保护路径都以文本声明文件随主仓库分发，CLI 只负责解释和执行这些声明。这样换机流程可以收敛为 `restore`（主仓库 + 基础包）+ 清单驱动的 `import` / `deps`（后续由 `sync` 批量完成）。

### 状态与文档分工

- `commands.md` 只写命令怎么用；
- `features.md` 记录特性目的与实现状态；
- 本文件只记录架构、决策以及未实现功能的设计。

新功能实现后只需在 `features.md` 更新状态，设计决策变更才更新本文件。

## 未实现功能的设计

以下功能尚未实现，这里记录设计意图与边界条件；状态见 [features.md](features.md)。

### 独立仓库透传

`dotf repo <name> <git-args...>`：按 `config.tsv` 中的路径，在该独立仓库目录内执行 git 命令（同样限制白名单），退出码透传。用于对单个独立仓库执行 `add` / `commit` / `push`，而无需 `cd`。

### 同步 sync

目标是在**不自动制造冲突**的前提下，让本机所有配置追上远端更新。常见情况（本地干净且仅落后远端）本质上就是 `fetch` + `--ff-only` 快进，不需要合并；只有本地同时有修改或有未推送提交、出现分叉时，才涉及合并决策。

1. 主仓库存在性检查；若主仓库有提交但 `work-tree` 缺失已跟踪文件，**只恢复缺失文件**，不覆盖本地已有修改。
   - 注意：第一次 clone 后 `dotf checkout` 可恢复文件，但之后文件被删时普通 `git checkout` 基本是空操作，因此需要单独实现“仅恢复缺失文件”。
2. 读取 `config.tsv`，逐个处理独立仓库：
   - 目录不存在或不是 Git 仓库：创建父目录后 `git clone`；
   - 已是 Git 仓库：`fetch` 后检查状态；
     - 本地干净且仅落后远端：`merge --ff-only` 快进更新；
     - 本地有修改、分叉、无 upstream 或 detached HEAD：记录失败，不覆盖；
   - 主仓库有远端时采用同样的 fetch + fast-forward 规则。
3. 单个仓库失败不影响其他仓库，最后汇总并返回非零退出码。

默认不自动 merge/rebase 的原因：主仓库的 work-tree 是 `$HOME`，合并冲突会把冲突标记直接写入真实配置文件（甚至 `.gitconfig`），批量非交互同步也没有能力安全解决冲突。后续如需支持，应作为显式选项（如 `dotf sync --merge` 或 `--strategy <ff-only|merge|rebase>`），由用户主动接受冲突风险；默认仍保持 `--ff-only`。

### 健康检查 doctor

- 扫描主仓库及清单中已有独立仓库的 `git ls-files`。
- 检查敏感项：`.ssh/`、各类 history、`.cache/`、`.local/share/`、chromium 配置、`.env`、`*.pem`、`id_rsa`、`id_ed25519`、token/key/credentials 等。
- 检查基础状态：主仓库是否存在、`config.tsv` 是否可解析、`status.showUntrackedFiles` 是否正确。
- 可根据 `base.txt` 报告缺失系统依赖，但默认不安装。
- 发现问题逐条输出并返回非零；无问题时输出简短通过信息。

### 补全与分发

- `dotf completion zsh` 输出静态补全脚本，支持子命令补全和按 `$HOME` 完成的路径，并可附带 `_dotf` 文件用于安装。
- 接入补全时把 `fpath` 设置放在 `compinit` 之前；不要在 `~/.zshrc` 里定义 `dotf()` 函数，否则会遮蔽安装的 CLI。
- 分发计划：npm 发布 + AUR `PKGBUILD`（包名 `dotf-cli`）。注意当前 `dist/` 被 git 忽略且 `package.json` 的 `files` 仅含 `dist`，发布前需补充构建产物策略（如 `prepare`/`prepack` 脚本）。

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
