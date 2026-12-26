# 包列表文件格式

`dotf` 的包列表文件是纯文本格式，目前只支持 pacman 包名列表。

## 基本格式

每行一个包名：

```text
# 基础依赖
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

可选包列表示例：

```text
# ~/.config/dotfiles/packages/dev.txt
fzf
ripgrep
fd
```

## 解析规则

- 编码：UTF-8
- 换行：支持 `\n` 和 `\r\n`
- 每行一个包名
- 行首和行尾空白会被去掉
- 空行忽略
- `#` 后面到行尾都是注释，支持整行注释和行尾注释：

  ```text
  zsh          # shell
  git
  ```

- 重复包名自动去重，保留第一次出现的顺序
- 包名只能包含：

  ```text
  A-Z a-z 0-9 @ . _ + -
  ```

- 包名不能以 `-` 开头，避免被当成 pacman 参数
- 一行中不允许用空格分隔多个包名，以下写法非法：

  ```text
  fzf ripgrep
  ```

- 非法行会报错并指出行号：

  ```text
  invalid package file line 3: invalid package name "--needed"
  ```

- 不支持版本号、AUR 标记、分组 section、manager 列等其他语法，只包含 pacman 包名。

## 使用位置

手动安装任意清单：

```bash
dotf deps <file> [--dry-run]
```

`dotf restore` 自动安装基础包：

```text
$DOTFILES_HOME/.config/dotfiles/packages/base.txt
```

`dotf restore` 交互选择可选包：

```text
$DOTFILES_HOME/.config/dotfiles/packages/*.txt
```

可选包扫描排除 `base.txt`、隐藏文件和子目录，只处理该目录的直接子文件。
