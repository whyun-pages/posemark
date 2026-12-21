# 项目级配置文件开发方案

> 状态：草案 v3（2026-12-20）　适用版本：Posemark 0.4.10 之后
> v2 改动：配置文件从 `.posemark/config.json` 改为根目录的 `posemark.yml`；键名统一为和 front matter 一致的短横线写法；补充 YAML 解析依赖和容错规则。
> v3 改动：查找到 `.git` 所在目录为止；新增第 9 节（P2），包括写回 `posemark.yml`、偏好设置的"项目"标签页（参考 VS Code 的 User / Workspace 设置）、网站导出设置迁移；原第 9–11 节顺延为第 10–12 节。

## 1. 现状

| 层级 | 位置 | 作用范围 | 说明 |
|---|---|---|---|
| 全局配置 | `%APPDATA%\Posemark\config.json`（`src/main/store.js`） | 所有文档 | 偏好设置、窗口状态、最近文件都混在这里 |
| 文档覆盖 | 文档的 front matter | 单个文档 | 只对导出相关的键生效（`resolveExportSettings`） |
| 网站导出 | 全局配置的 `websiteBooks[目录路径]` | 单个目录 | 存在全局配置里，换机器就丢了，也没法提交到仓库 |

缺少中间这一层：**同一个文件夹（笔记库、文档仓库）共用一套设置，而且能跟着仓库走。**

典型需求：

- 某个文档仓库统一用 `night` 主题导出 PDF，纸张 A4，页眉写项目名。
- 某个仓库的图片统一放到 `images/${filename}`，不用默认的 `assets`。
- 博客仓库打开"保留单个换行"，技术文档仓库关掉。
- 网站导出的章节顺序和书籍设置提交到仓库，别人拉下来直接能导出。

## 2. 目标和非目标

**目标**

- 在项目根目录放一个 `posemark.yml`，打开这个文件夹或其中的文档时自动生效。
- 写法和 front matter 一致：同样是 YAML，键名也一样。可以把它理解成"整个项目的默认 front matter"，两边的配置行可以直接复制。
- 合并顺序：`DEFAULTS → 全局 → 项目 → front matter → 命令行参数`，后面的覆盖前面的。
- 文件改动后实时生效。偏好设置界面要能看出哪些值被项目覆盖了。
- 命令行 `posemark export` 同样会读取项目配置。

**P1 不做、放到 P2 的**

- 在偏好设置界面里直接编辑项目配置（P1 只提供"打开文件"，P2 加入"项目"标签页，见 9.2）。
- 网站导出设置保存到项目配置（P1 仍存在全局配置里，P2 迁移，见 9.3）。

**非目标（本方案不做）**

- 多层项目配置叠加（子目录再放一份覆盖上层）。
- 项目自带主题 CSS（放到 P3）。

## 3. 文件格式和位置

### 3.1 文件名

```
<项目根目录>/
  posemark.yml       ← 项目配置（建议提交到 git）
```

- 同时认 `posemark.yml` 和 `posemark.yaml`。两个都存在时用 `.yml`，并在状态栏提示另一个被忽略了。
- 放在根目录的一个可见文件，打开仓库一眼就能看到，和 `mkdocs.yml`、Jekyll 的 `_config.yml` 是同一种习惯。
- 不再使用 `.posemark/` 目录。以后需要项目主题等附带文件时，在 yml 里用路径指过去（比如 `themes: ./themes`），不强制约定目录。

### 3.2 内容示例

```yaml
# posemark.yml —— 本项目所有文档的默认设置，文档自己的 front matter 仍然优先
export-theme: night
pdf-paper: A4
pdf-header: "${title} — 内部文档"
image-folder: images/${filename}
preserve-line-breaks: true
wechat-accent: "#d4380d"   # 颜色值必须加引号，否则 # 后面会被当成注释
```

### 3.3 键名规则

为了和 front matter 一致，**标准写法是短横线（kebab-case）**：

1. **标准键名**：把全局配置 `DEFAULTS` 里的 camelCase 键名机械地转成短横线写法，比如 `pdfPaperSize` → `pdf-paper-size`、`preserveLineBreaks` → `preserve-line-breaks`、`wechatAccent` → `wechat-accent`。
2. **front matter 已有的简写同样有效**：`export-settings.js` 里已经定义的 `pdf-paper`、`pdf-margin`、`pdf-theme`、`export-theme`、`html-outline` 等，直接复用那张对照表。`pdf-margin: 10 20` 这类组合写法也按 front matter 的规则展开。
3. **camelCase 也能用**：写成 `pdfPaperSize` 照样生效，方便从全局 `config.json` 里直接复制过来。
4. 同一个设置写了两种键名时，以文件里后出现的为准，并给出提示。

模板、帮助文档、偏好设置里的提示文案统一使用短横线写法。

实现上用一张统一的对照表 `KEY_ALIASES`：短横线标准名、front matter 简写、camelCase → 内部键名（camelCase）。front matter（`resolveExportSettings`）和项目配置共用这张表，避免两边的键名对不上。

### 3.4 结构

v1 使用**扁平结构**，一个设置一行，和 front matter 一样。不用分组写法（比如 `pdf:` 下面嵌套 `paper: A4`），否则就和 front matter 对不上了。

唯一的例外留给 P2：网站导出的设置（章节顺序、书籍信息）本身就是嵌套结构，单独放在一个 `website:` 段里，格式见 9.3。

### 3.5 查找规则

找到第一个就停：

1. **从当前文档所在目录开始往上逐级找** `posemark.yml` / `posemark.yaml`。
2. **遇到含有 `.git` 的目录就停在这一层**（这一层本身也会检查）；没有 `.git` 时一直找到磁盘根目录。这样仓库外面零散的配置文件（比如误放在 `E:\` 根目录的）不会混进来。`.git` 是目录还是文件（worktree、submodule 的 `.git` 是文件）都算。
3. 当前没有打开的文档（比如新建的未命名文档）时，从窗口打开的文件夹（`S.folder`）开始，按同样的规则往上找。
4. 都找不到就没有项目配置。

这套规则参考了 Prettier（从文件所在目录往上找，找到第一个就停），再用 `.git` 作为项目边界。VS Code、Obsidian 那种只看打开文件夹根目录的做法不适合 Posemark，因为单独双击打开 md 文件是常见用法。

往上找而不是只看 `S.folder`，是因为：

- 单独双击打开一个 md 文件、没打开文件夹时，项目配置也应该生效；
- 打开的是仓库里的子目录时，仓库根目录下的配置也应该生效；
- 命令行导出只知道文件路径，用同一套查找规则才能保证结果一致。

`posemark.yml` 所在的目录叫"项目根目录"，下文里的相对路径都相对它来解析。

## 4. YAML 解析和容错

### 4.1 解析库

- 主进程的代码不经过打包，直接放进安装包（`build.files` 里写的是 `src/main/**`），所以第三方库只能来自 `package.json` 的 `dependencies`。目前那里只有 `iconv-lite`，新增一个运行时依赖有先例。
- **选用 [`yaml`](https://www.npmjs.com/package/yaml) 这个库**（eemeli/yaml）：
  - 没有其他依赖；
  - 默认按 YAML 1.2 core schema 解析，不会把 `no`、`on` 当成布尔值（避免"挪威问题"）；
  - 出错时给出行号和列号；
  - 提供 Document API，改写文件时能保留注释，以后从界面写回项目配置用得上。
- 不用 `js-yaml`：它在 `node_modules` 里只是 electron-builder 带进来的间接依赖，打包时不会被带上；而且改写文件时保留不了注释。
- 不复用 front matter 那个手写的解析器（`splitFrontMatter`）：它不支持嵌套和类型，P2 的 `website:` 段用不了。front matter 是否改用同一个库可以以后再定，不在本方案范围内。

### 4.2 容错规则

YAML 有几个容易踩的坑，在 `sanitize` 里统一处理：

| 情况 | 例子 | 处理 |
|---|---|---|
| 颜色值没加引号，被当成注释 | `wechat-accent: #d4380d` → 值为空 | 值为空、而原文那一行在冒号后面有 `#` 时，提示"颜色值请加引号"。模板里的示例一律加引号 |
| 字符串类型的键写了数字 | `pdf-header: 2026` | 转成字符串 `"2026"` |
| 布尔类型的键写了 yes/no | `pdf-landscape: yes`（YAML 1.2 下是字符串） | 接受 `yes/no/on/off/true/false`（不区分大小写），和 front matter 现有规则保持一致 |
| 数字类型的键写了字符串 | `indent-size: "4"` | 能转成数字就接受，否则丢掉并提示 |
| 枚举取值不合法 | `pdf-paper: A9` | 丢掉这一项并提示，其他项照常生效 |
| 缩进错误、用了 Tab 等语法错误 | | 整个文件不生效，提示行号和列号（见 6.5） |
| 顶层不是键值对 | 文件内容是一个列表 | 同上 |
| 空文件、只有注释 | | 等同于没有设置，不报错 |

文件统一按 UTF-8 读取，并去掉 BOM。

## 5. 哪些设置可以放进项目配置

用**白名单**控制，只有和"文档内容、渲染、导出"有关的设置才允许放进项目配置。个人习惯、窗口状态和可能执行命令的设置一律不允许。下表都用短横线标准名。

| 类别 | 允许 | 说明 |
|---|---|---|
| 编辑与渲染 | `inline-math` `smart-typography` `emoji` `github-alerts` `strict-mode` `preserve-line-breaks` `indent-size` `code-wrap` `line-numbers-in-code` `auto-pair-brackets` `auto-pair-markdown` `emoji-autocomplete` `paste-html-as-markdown` `spellcheck` `default-extension` | 影响文档写法和显示结果 |
| 公式 / 图表 | `math-numbering` `math-physics` `mermaid-theme` `mermaid-sequence-numbers` `mermaid-flowchart-curve` | |
| 图片 | `image-insert` `image-folder` `image-use-relative-path` `image-dot-slash` `image-url-escape` | `image-insert: upload` 仍然使用全局配置的图床 |
| 导出 | `export-theme` `export-folder` `export-image-width` `pdf-*`（全部） `html-outline` `html-head` `html-body` | `export-folder` 写相对路径时相对项目根目录 |
| 公众号 | `wechat-*`（全部） | |
| 以后新增 | `ubb-dialect` 等 | 新增设置时在白名单里登记 |

**不允许的设置**（出现了就忽略，并给出提示）：

- **个人显示习惯**：`language` `theme` `theme-dark` `theme-follow-system` `font-size` `line-width` `wide-mode` `wide-line-width` `reading-speed` `focus-mode` `typewriter-mode` `source-mode` `show-sidebar` `show-status-bar` `auto-save*` `confirm-on-close` `export-open-after` `tree-*` `files-view` `outline-*`
- **窗口和历史状态**：`recent-*` `pinned-folders` `closed-files` `last-folder` `active-file` `window-bounds` `last-export` `launch-*` `record-recent` `sidebar-*`
- **可能执行外部命令（安全原因）**：`image-uploader` `image-picgo-path` `image-piclist-url` `image-upload-command`。理由见第 8 节。
- **`website-books`**：结构不一样，不能直接放进项目配置。P2 改为 `website:` 段单独处理，见 9.3。

**类型检查**：每个值都和 `DEFAULTS` 里同名键的类型比对（boolean / number / string），按 4.2 的规则做宽松转换；枚举类的键（如 `pdf-paper-size`、`math-numbering`、`wechat-heading-style`）再检查取值是否合法。

## 6. 架构

### 6.1 读文件放在主进程，合并放在渲染进程

原因：

- 读文件、往上查找、监听文件变化都需要 `fs`，只能在主进程里做。
- 每个窗口打开的文件夹和文档不同，所以项目配置是**每个窗口各自一份**。渲染进程本来就知道自己当前的文档和文件夹，在渲染进程里合并最简单。全局 `config:changed` 广播的逻辑不用动。

```
主进程                                         渲染进程
┌────────────────────────────┐   project:load     ┌──────────────────────────┐
│ project-config.js          │◀───────────────────│ 文档 / 文件夹切换时请求   │
│  findProjectConfig(dir)    │                    │                          │
│  parseProjectYaml          │──────────────────▶ │ S.project = {root, file, │
│  normalizeKeys / sanitize  │ {root,file,values, │   values, warnings}      │
│  watch(file)               │  warnings,error}   │                          │
│                            │  project:changed   │ S.config = merge(        │
│                            │───────────────────▶│   S.globalConfig,        │
└────────────────────────────┘                    │   S.project.values)      │
                                                  └──────────────────────────┘
```

`values` 里的键已经统一成内部的 camelCase，渲染进程不需要再关心键名的几种写法。

### 6.2 新模块 `src/main/project-config.js`

只放纯函数，加上一个很薄的监听器，方便单元测试：

- `findProjectConfig(startDir)` → 配置文件路径或 `null`（同时检查 `.yml` / `.yaml`）
- `parseProjectYaml(text)` → `{ data, error }`，用 `yaml` 库解析，错误里带行号和列号
- `normalizeKeys(data)` → 按 `KEY_ALIASES` 把三种键名统一成 camelCase，记录重复键
- `sanitize(obj, DEFAULTS)` → `{ values, warnings }`，在这里做白名单过滤、类型转换和 4.2 的容错
- `PROJECT_KEYS`：白名单，和 `DEFAULTS` 放在一起导出，新增设置时就不容易漏
- `loadProject(startDir)` → `{ root, file, values, warnings, error }`，结果按文件路径和修改时间缓存

`KEY_ALIASES` 要同时给主进程（CommonJS）和渲染进程的 `export-settings.js`（ESM，经 esbuild 打包）使用。做法：写成一个只包含数据的 CommonJS 文件放在 `src/main/` 下，渲染进程通过 esbuild 引入（esbuild 支持在 ESM 里 import CommonJS）。

### 6.3 IPC

| 通道 | 方向 | 内容 |
|---|---|---|
| `project:load` | 渲染进程 → 主进程（invoke） | 参数 `{ docPath, folder }`，返回 `loadProject` 的结果；同时主进程开始监听这个配置文件 |
| `project:changed` | 主进程 → 渲染进程 | 配置文件被修改、新建或删除时，重新加载后推给使用这个文件的窗口 |
| `project:open` | 渲染进程 → 主进程 | 打开项目配置；文件不存在时先按模板创建 |
| `project:write`（P2） | 渲染进程 → 主进程（invoke） | 写回 `posemark.yml`，见 9.1 |

监听方式：如果配置文件在窗口已经打开的文件夹里，复用现有的递归文件夹监听（`main.js` 约 730 行的 `entry.watcher`），在回调里匹配根目录下的 `posemark.yml` / `posemark.yaml`。如果文件在文件夹之外（往上找到的），就单独 `fs.watch` 这个文件所在的目录。注意：新建配置文件也要能触发重新加载，所以要监听目录，而不能只监听文件本身。

### 6.4 渲染进程改动（`src/renderer/main.js`）

为了让改动尽量小，**`S.config` 继续表示"最终生效的配置"**，另外新增两个字段：

- `S.globalConfig`：全局配置原值，只给偏好设置界面使用。
- `S.project`：项目配置的加载结果。

具体改动：

1. 新增 `recomputeConfig()`：`S.config = { ...S.globalConfig, ...S.project.values }`，然后调用 `applyRuntimeConfig()`。
2. 把所有 `S.config = await window.ink.setConfig(...)`（大约 10 处）改成 `S.globalConfig = await window.ink.setConfig(...); recomputeConfig()`；`onConfig` 回调也照此修改。
3. 打开文档、切换文档、`setFolder()` 时调用 `refreshProject()`。项目根目录没变就不做任何事。
4. `buildExport` 本来就读 `S.config`，项目里的导出设置自动生效。front matter 照旧最后覆盖，合并顺序自然是对的。
5. **主进程读取的、可放进项目配置的键**：目前只有 `exportFolder`（`exportDefaultPath` 里用 `cfg('exportFolder')`）。改成由渲染进程在导出 payload 里带上 `exportFolder`（已经按项目根目录解析成绝对路径），主进程优先使用 payload 里的值。

### 6.5 界面

- **状态栏**：生效时显示一个小标记（比如 `⚙ posemark.yml`），点击打开配置文件。悬停提示配置文件路径和被忽略的键。
- **偏好设置的覆盖提示**（只读；放在 P2，和 9.2 的"项目"标签页一起做）：
  - 顶部横幅："当前项目设置（`D:\notes\posemark.yml`）覆盖了 N 项"，带一个"打开文件"按钮。
  - 被覆盖的字段旁边显示"项目覆盖"标记，悬停时显示项目里的值和它在 yml 里的键名。字段本身仍然可以编辑，但改的是全局值，提示文案里写清楚。
  - 每个可放进项目配置的字段，在提示文案里写出它的短横线键名（比如"项目配置：`pdf-paper`"），方便用户照着写。
- **菜单**：在"文件"菜单里加"项目设置…"。
  - 没有配置文件时，在当前文件夹的根目录创建 `posemark.yml` 模板：开头是一段说明注释，下面是注释掉的常用键（颜色值带引号），按"导出 / PDF / 图片 / 公众号"分段。
  - 创建后（或已有文件时）直接在 Posemark 里打开编辑，见 6.6。（P1 最初用系统默认程序打开，已改掉。）
- **出错时**：YAML 语法错误的话，整个文件不生效，状态栏标记变成红色，提示里给出错误的行号和列号。不要静默回退到上一次成功读取的内容，否则用户会搞不清当前到底用的是哪份配置。单个键的问题（4.2 表格里的情况）只丢掉那一项，标记显示为黄色。

### 6.6 在 Posemark 里编辑 posemark.yml

"项目设置…"菜单、状态栏标记和侧边栏都会在 Posemark 自己的编辑器里打开 `posemark.yml`，不再交给系统程序。

- **怎么认出来**：只看文件名，`posemark.yml` 或 `posemark.yaml`（不区分大小写）。其他 `.yml` 文件不变。
- **编辑器**（`editor.js` 的 `setDocKind`）：
  - Markdown 语言换成 `@codemirror/lang-yaml`，显示行号，用等宽字体（沿用源码模式的样式）。
  - 关掉 Markdown 专用的东西：实时预览、自动配对、智能引号（会把 `"` 换成弯引号，YAML 就坏了）、emoji 补全、拼写检查。
  - 切回 `.md` 文件时，按当时的源码模式开关恢复。
- **行内提示**：边输入边检查，停顿 300 毫秒后把当前文本（不管有没有保存）发给主进程的 `project:check`。它和加载时用同一套解析和校验规则。有问题的行左边加一条色带并着色，黄色表示警告、红色表示语法错误，悬停显示原因（已翻译）。
- **保存**：保存后立刻重新加载项目配置。主进程的监听器也会发现变化，但状态栏不用等它。
- **屏蔽的功能**：段落和格式命令、图片命令、导出（导出设置、公众号设置、网站导出除外）、源码模式、专注模式、重新加载图片。调用时提示"编辑 posemark.yml 时不可用"。菜单、快捷键、工具栏按钮都走同一个 `runCommand` 入口。粘贴只按纯文本处理，不转 Markdown、不存图片；往编辑区拖图片也不插入。大纲显示"posemark.yml 没有大纲"。
- **侧边栏**：即使没开"显示所有文件类型"，`posemark.yml` 也会列出来，点击在 Posemark 里打开。

## 7. 命令行

- `runCliExport` 用的隐藏窗口会走同一套渲染进程逻辑。只要导出时带上 `docPath`，项目配置就会自动生效，不需要额外处理。
- 新增 `--no-project`：忽略项目配置（`cli-args.js` 里加一个布尔参数，传给隐藏窗口）。
- `--theme`、`--set` 等命令行参数仍然优先于项目配置和 front matter。`--set` 也接受短横线键名，和项目配置一致。
- 项目配置有语法错误时，命令行导出在 stderr 里打印错误位置，并以非零退出码结束，不要带着错误配置继续导出。

## 8. 安全

用户可能会打开从网上 clone 的仓库，所以项目配置必须是**"只改变渲染结果，不能执行任何东西"**：

- 图床相关的键（`image-upload-command`、`image-picgo-path` 等）会执行外部程序，或者把图片发到指定地址，所以一律不允许放进项目配置。否则别人只要往仓库里放一个 `posemark.yml`，就能在用户粘贴图片时执行任意命令。
- YAML 解析只用 `yaml` 库的默认 schema，**不启用自定义标签**（如 `!!js/function`），不会因为解析文件而执行代码。
- `html-head` / `html-body` 只影响导出出来的 HTML 文件，而且 front matter 里本来就能写 `html-head`，项目配置没有带来新的风险。不过需要确认导出 PDF / PNG 用的临时窗口是否关闭了 JavaScript（`main.js:1064` 的 PDF 窗口是 `javascript: false`，PNG 窗口需要核对），保持现状即可。
- `export-folder` 只决定保存对话框的默认目录；用"用上次的设置导出"时，也只是写到上次导出的目录。项目配置不会让程序悄悄往任意路径写文件。
- 以后如果确实需要项目级的图床设置，再加"信任这个文件夹"的确认流程（类似 VS Code 的 Workspace Trust），不在 v1 范围内。
- P2 写回文件时也只写白名单里的键和 `website:` 段，界面上没有入口能把禁止的键写进 `posemark.yml`。
- `website:` 段里的 `output-name` 来自仓库文件，属于不可信输入：读取时要校验它只是一个文件夹名（不含 `/`、`\`、`..`、盘符），不合格就忽略，防止导出时写到别的位置。

## 9. P2：写回 posemark.yml、项目设置界面、网站导出迁移

P2 的两个功能（偏好设置的"项目"标签页、网站导出设置迁移）都需要**由程序修改 `posemark.yml`**，所以放在同一阶段做：写回的代码只写一次，测试也一起覆盖。

### 9.1 写回机制（两个功能共用）

在 `src/main/project-config.js` 里新增 `writeProjectConfig(file, changes)`，通过 IPC `project:write` 调用：

- `changes` 的格式：`{ set: { 内部键名: 值 }, unset: [内部键名], website: { 源目录: 书籍设置 | null } }`。
- **只改动涉及的键，保留文件里的其他一切**：用 `yaml` 库的 `parseDocument` 读成 Document，用 `setIn` / `deleteIn` 修改，再 `String(doc)` 写回。注释、空行、键的顺序、引号风格都保留。
- **键名沿用文件里已有的写法**：用户写的是 `pdf-paper`，修改时还写回 `pdf-paper`，不会变成 `pdf-paper-size`。文件里没有的键，用短横线标准名新增，追加在末尾（`website:` 段之前）。
- **颜色等含 `#` 的字符串一律加引号写出**，避免 4.2 里说的被当成注释的问题。
- **文件不存在时**：先按模板创建，再写入。创建位置：从当前文件夹往上找到的 `.git` 所在目录；没有 `.git` 时就是当前文件夹。
- **文件有语法错误时拒绝写入**，提示错误位置，提供"打开文件"按钮，绝不覆盖用户的文件。
- **外部修改检测**：加载时记下文件内容的哈希。写入前重新读一遍，哈希变了说明期间在外部被改过：重新解析最新内容，在它上面应用本次修改（只改涉及的键，通常不会冲突）。如果本次要改的键在外部也被改过，弹框让用户选择"用我的修改覆盖这几项"或"放弃我的修改"。
- **原子写入**：先写临时文件再改名，和现有保存文档的做法一样（文件夹监听会忽略 `*.tmp`）。
- 保留原文件的换行符（`\r\n` / `\n`）；带 BOM 的文件写回时也带 BOM。
- 写入后文件监听会触发 `project:changed`，所有使用这份配置的窗口（包括网站导出窗口）都会刷新，不用单独通知。
- 白名单之外的键在这里再拦一次，即使渲染进程传过来也不写。

### 9.2 偏好设置的"项目"标签页

参考 VS Code 设置界面的 User / Workspace 两个标签页：

```
┌ 偏好设置 ─────────────────────────────────────────────┐
│ [ 全局 ]  [ 项目：D:\notes\posemark.yml ]   🔍 搜索    │
├───────────────────────────────────────────────────────┤
│ 导出                                                  │
│   导出主题      [ night        ▾ ]   项目已设置  ↺ 重置 │
│   纸张大小      [ A4（继承全局）▾ ]                     │
│   …                                                   │
└───────────────────────────────────────────────────────┘
```

- **两个标签页**：
  - **全局**：和现在一样，改的是全局 `config.json`。
  - **项目**：改的是 `posemark.yml`，标签上显示文件路径，旁边有"打开文件"按钮。
- **没有项目配置时**："项目"标签页显示"当前文件夹还没有项目配置"和"创建 posemark.yml"按钮（创建位置同 9.1）。没有打开文件夹、也没有打开文档时，"项目"标签页不可用。
- **项目标签页只显示白名单里的设置**：分区和全局一致，没有可放进项目的设置的分区（如外观、文件树）整个隐藏。搜索时，只能全局设置的项显示为灰色，提示"只能在全局设置中修改"，和 VS Code 一样。
- **每一项有两种状态**：
  - **未设置**：显示继承来的全局值，灰色字，标注"继承全局"。用户一改动，就写入 `posemark.yml`。
  - **已设置**：正常显示项目里的值，旁边有"项目已设置"标记和"重置"按钮。点重置会从 `posemark.yml` 里删掉这个键，恢复为继承全局。
- **全局标签页里的覆盖提示**：P1 已有的"项目覆盖"标记保留。点击它跳到"项目"标签页的同一项，相当于 VS Code 的"Also modified in: Workspace"。
- **写入时机**：开关、下拉框改动后立即写入；文本框和数字框停止输入 500 ms 后再写，避免每敲一个字就写一次文件、在 git 里产生大量中间状态。
- **公众号样式面板**：它是单独写的面板（`renderWeChatPanel`），不走通用字段渲染，需要单独接入"项目"模式。工作量里单列。
- **出错时**：`posemark.yml` 有语法错误时，"项目"标签页整页只读，顶部显示错误位置和"打开文件"按钮。

### 9.3 网站导出设置迁移

**现状**：网站导出窗口底部有一个默认勾选的"记住这本书的设置"。导出成功后，书名、副标题、作者、配色、纸张、字号、阅读模式、输出名、章节顺序和排除的章节，存进全局配置的 `websiteBooks[源目录绝对路径]`（`src/main/website-window.js`）。章节用 `ch-` 加相对路径哈希值作为 id（`src/main/website-export.js`）。

迁到 `posemark.yml` 之后，保存设置就等于改了仓库里的文件，交互要按下面 6 点调整。

#### ① 数据格式：按源目录区分，章节用相对路径

```yaml
website:
  docs/guide:              # 源目录，相对项目根目录；"." 表示项目根目录本身
    title: 使用指南
    subtitle: ""
    author: 张三
    color: "#264a70"
    paper: warm
    font-size: 15
    mode: book
    output-name: guide
    order:                 # 只有手动调整过顺序时才写；路径相对源目录
      - intro.md
      - install.md
      - advanced/plugins.md
    exclude:
      - drafts/todo.md
```

- 一个仓库可以导出好几本书（比如 `docs/guide`、`docs/api`），所以按源目录分开存。
- 章节写成相对路径，而不是现在的哈希 id，这样在 git 里看得懂改了什么。读取时用同样的规则（`'ch-' + digest(相对路径)`）换算成 id，`ui.js` 不用改。
- **`order` 只在用户手动调整过顺序时才写**：和扫描得到的默认顺序一样时不写，避免文章很多时（上限 2000 篇）yml 变得很长。不在 `order` 里的新文章，按现有逻辑排在最后。`exclude` 只列被排除的文章。
- 列表里的文件已经不存在时，读取时忽略，下次保存时自动清理掉。
- 键名同样用短横线写法（`font-size`、`output-name`），和其他设置保持一致。

#### ② 交互：保存到项目时改为明确的"保存"操作

打开网站导出窗口时，用源目录按 3.5 的规则查找项目配置，分两种情况：

- **源目录属于某个项目**（找到了 `posemark.yml`）：
  - 去掉"记住这本书的设置"勾选框，换成一行状态加一个按钮："设置保存在 `posemark.yml`　[保存设置]"。
  - "保存设置"和"导出"互相独立：不导出也能保存章节顺序；导出时也不会自动写文件。
  - 有未保存的修改时，按钮旁边显示"有未保存的修改"；关闭窗口时如果还有未保存的修改，询问"保存 / 不保存 / 取消"。
- **源目录不属于任何项目**：保持现在的交互，"记住这本书的设置"仍然存进全局 `websiteBooks`。旁边加一个小链接"改为保存到项目配置"，点击后按 9.1 的规则创建 `posemark.yml`，再把设置写进去。

#### ③ 从全局配置迁移

- 打开目录时，如果 `posemark.yml` 里没有这本书的设置，而全局 `websiteBooks` 里有，窗口顶部显示提示条："这本书的设置目前只保存在本机。迁移到 posemark.yml 后可以随仓库共享。　[迁移]　[暂不]"。
  - **迁移**：把设置转换成 ① 的格式写入 `posemark.yml`，然后删除全局里的这一条。
  - **暂不**：本次继续使用全局里的设置；在全局配置里记下"这个目录不再提示"，以后不再打扰。
- 两边都有时，以 `posemark.yml` 为准，全局里的那一条不再使用，并在提示条里提供"清理本机旧设置"。

#### ④ 外部修改和出错

- 网站导出窗口也订阅 `project:changed`。
  - 没有未保存的修改时，直接重新加载设置并刷新预览。
  - 有未保存的修改时，提示"posemark.yml 已在外部修改"，让用户选"重新加载（放弃我的修改）"或"保留我的修改"。选后者时，保存只替换这本书那一条，按 9.1 的外部修改检测处理。
- `posemark.yml` 有语法错误时，"保存设置"按钮不可用，提示错误位置；书籍设置退回默认值，但仍然可以导出。

#### ⑤ 导出目录

- 选择保存位置的对话框，默认目录现在用的是全局的 `exportFolder`（`website-window.js` 里的 `cfg('exportFolder')`）。改为优先使用项目配置里的 `export-folder`（相对路径按项目根目录解析）。

#### ⑥ 代码改动

- `website-window.js`：
  - `website:scan` 返回 `settings` 时，按项目配置或全局配置读取，并附带 `storage: 'project' | 'global'`、配置文件路径、是否需要显示迁移提示。
  - 新增 `website:save`，调用 9.1 的 `writeProjectConfig` 只写 `website.<源目录>`。
  - `website:write` 只在全局模式下写 `websiteBooks`，项目模式下不再写任何配置。
- `site-export/ui.js`、`index.html`：底部的保存区域、迁移提示条、未保存状态、关闭前询问。
- 新增转换函数：`websiteBooks` 条目和 `website:` 段格式互相转换（哈希 id ↔ 相对路径），写成纯函数方便测试。
- `site-export/README.md`：更新"记住这本书的设置"那一段说明。

## 10. 测试

- **单元测试 `test/project-config.test.mjs`**：
  - 往上查找：在临时目录里建 `a/b/c/doc.md` 和 `a/posemark.yml`，从 `c` 开始应该能找到 `a`；找不到时返回 `null`；`.yml` 和 `.yaml` 同时存在时用 `.yml` 并给出提示；`a/.git` 存在时不会找到 `a` 上一级的配置，`a` 自己的配置仍然生效；`.git` 是文件（worktree）时同样作为边界。
  - 键名：短横线标准名、front matter 简写（`pdf-paper`、`pdf-margin: 10 20`）、camelCase 三种写法得到相同结果；同一设置写两次时给出提示。
  - YAML 容错：没加引号的颜色值给出提示；`pdf-header: 2026` 转成字符串；`yes/no` 转成布尔值；枚举非法时丢掉；Tab 缩进报错并带行号；空文件、只有注释的文件不报错；BOM。
  - 白名单：不允许的键被丢掉，并出现在 warnings 里；图床键被拒绝。
  - 合并顺序：全局 → 项目 → front matter，用现有的 `resolveExportSettings` 验证 front matter 仍然最后覆盖。
  - `KEY_ALIASES` 和 `export-settings.js` 的对照表一致（防止以后两边改漏）。
- **集成**：在 `--export-test` 自检里加一个带 `posemark.yml` 的样例文件夹，检查导出的 HTML 用了项目指定的主题。命令行导出加 `--no-project` 的对照组，以及语法错误时退出码非零的用例。
- **打包**：`pnpm dist` 后确认安装包里带有 `yaml` 库，安装版能正常读取项目配置（主进程不打包，漏装依赖只会在安装版里暴露）。
- **人工**：两个窗口分别打开两个有不同配置的文件夹，确认互不影响；修改、新建、删除配置文件后实时生效；故意写错 YAML，看提示是否正常。

**P2 追加：**

- **写回（`test/project-config-write.test.mjs`）**：
  - 修改、新增、删除一个键后，文件里的注释、空行、其他键的顺序和引号风格都不变（和期望文本逐字比对）。
  - 用户写的是简写（`pdf-paper`）时，写回仍用简写；新增的键用短横线标准名。
  - 含 `#` 的颜色值写出时带引号；`\r\n` 换行和 BOM 保留。
  - 有语法错误时拒绝写入，文件内容不变。
  - 外部修改检测：加载后在外部改了别的键，写入时两边的修改都保留；改了同一个键时返回冲突。
  - 禁止的键（如 `image-upload-command`）即使传进来也不会被写入。
- **网站设置转换**：`websiteBooks` 条目 ↔ `website:` 段互相转换后内容一致；顺序和默认顺序相同时不写 `order`；已删除的文件被清理；`output-name` 含 `..`、`/` 时被忽略。
- **集成**：`pnpm test:website` 增加用例：项目模式下点"保存设置"后 `posemark.yml` 出现对应的 `website:` 条目，再次打开窗口时章节顺序和书籍设置恢复；全局模式的"记住设置"行为不变；迁移提示条点"迁移"后全局条目被删除。
- **人工**：偏好设置"项目"标签页逐项修改、重置，用 `git diff` 检查 `posemark.yml` 只改了对应的行；外部编辑器和 Posemark 同时改 `posemark.yml` 时的冲突提示。

## 11. 分期和工作量

| 阶段 | 内容 | 预估 |
|---|---|---|
| P1 | `project-config.js`（查找、YAML 解析、键名对照、白名单、类型转换和容错）+ 单元测试；接入 `yaml` 依赖 | 1.5 天 |
| P1 | IPC、文件监听、渲染进程合并（`S.globalConfig` / `S.project` 改造），导出 payload 带 `exportFolder` | 1 天 |
| P1 | 状态栏标记、"项目设置…"菜单和模板、错误提示、中文文案 | 0.5 天 |
| P1 | 命令行接入和 `--no-project`、自检用例、打包验证 | 0.5 天 |
| P2 | 写回机制 `writeProjectConfig`（保留注释、沿用键名、外部修改检测、原子写入）+ 单元测试（9.1） | 1 天 |
| P2 | 偏好设置"项目"标签页：两个标签页、继承 / 已设置两种状态、重置、全局页的覆盖标记和跳转、字段提示里的键名、错误时只读（9.2，含 6.5 的覆盖提示） | 1.5 天 |
| P2 | 公众号样式面板接入"项目"模式（9.2） | 0.5 天 |
| P2 | 网站导出设置迁移：数据转换、按源目录区分、保存按钮和未保存状态、迁移提示条、外部修改处理、导出目录、README（9.3） | 2 天 |
| P2 | 生成 JSON Schema（由 `DEFAULTS` + `PROJECT_KEYS` 生成，发布到官网），模板首行加 `# yaml-language-server: $schema=…`，VS Code 的 YAML 插件就能补全 | 0.5 天 |
| P3 | front matter 改用 `yaml` 库解析（单独评估兼容性）；项目主题（yml 里用 `themes:` 指定目录）；`posemark.local.yml`（个人覆盖，不提交）；信任文件夹机制和项目级图床；Posemark 内直接编辑 YAML | 待定 |

P1 合计约 3.5 天（比 v1 方案多 0.5 天，用于 YAML 依赖、键名对照和容错处理）。P2 合计约 5.5 天。

P1 完成后可以单独发版：项目配置只读就已经能用。P2 内部建议按"写回机制 → 项目标签页 → 网站导出迁移"的顺序做，后两项都依赖写回机制。

## 12. 待确认

1. ~~查找范围~~ —— **已定（2026-12-20）：从文档所在目录往上找，遇到 `.git` 所在目录为止**，见 3.5。
2. ~~编辑器主题能不能放进项目配置~~ —— **已定（2026-12-20）：暂时不允许**，`theme` 保持在禁止列表里。
3. ~~网站导出设置迁移到项目里是否要提前做~~ —— **已定（2026-12-20）：留在 P2**，和偏好设置的"项目"标签页一起做，共用写回机制，见第 9 节。
4. ~~front matter 是否也改用 `yaml` 库解析~~ —— **已定（2026-12-20）：以后再做**，不放进本方案，已列入 P3。
