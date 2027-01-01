# Posemark

[English](README.md) | 简体中文

一款 Typora 风格的桌面 Markdown 编辑器：你写的是纯 Markdown，编辑器就地渲染——标题显示成标题，表格显示成表格，
`#`、`**`、` ``` `、`$$` 这些标记只在光标所在的那一行重新出现。

基于 Electron + CodeMirror 6 + markdown-it + KaTeX + Shiki + Mermaid 构建。

## 运行

```bash
pnpm install         # 只需一次（本机的 Electron 安装见下文）
pnpm start           # 构建渲染进程代码包，然后启动 Electron
pnpm dev             # 文件变动时自动重新构建（渲染进程）
```

包管理器是 **pnpm 11**（`package.json` 中用 `packageManager` 固定版本，允许执行的构建脚本列在
`pnpm-workspace.yaml` 里）。在本机上，pnpm 的脚本审批和 Electron 二进制下载都需要先处理一次：

```bash
pnpm approve-builds --all                       # 允许 esbuild 执行 postinstall
export ELECTRON_SKIP_BINARY_DOWNLOAD=1          # 不让 electron 的 install.js 联网下载
pnpm install
```

然后把官方的 `electron-v<version>-win32-x64.zip`（来自
`https://registry.npmmirror.com/-/binary/electron/<version>/`）解压到
`node_modules/.pnpm/electron@<version>/node_modules/electron/dist/`，并在同级目录的 `path.txt`
里写入 `electron.exe`。之后运行 `pnpm exec electron --version`，应输出你放进去的版本号。

## 测试与发布

```bash
pnpm test            # 单元测试（node:test）：Markdown 渲染、路径、图片、公式、图表、大纲、字数统计、草稿、用户主题
pnpm test:website    # 构建并验证网站导出界面及可离线阅读的便携输出
pnpm test:interaction # 构建并用键盘、鼠标和粘贴操作驱动真实编辑器（`-- list` 只跑某一类）
pnpm test:shell      # Windows：编译并冒烟测试 Microsoft Store 版的原生右键菜单扩展
pnpm dist            # 为当前操作系统打包安装程序，输出到 release/
pnpm dist:store      # Microsoft Store 安装包（MSIX/.appx），输出到 release/
pnpm icons           # 从 build/icon.svg 重新生成所有图标
```

每次 push 和 pull request，CI 都会在 Linux、Windows 和 macOS 上运行测试并构建渲染进程。发布新版本时，
先修改 `package.json` 中的 `version` 并提交，再推送对应的 tag：

```bash
git tag v0.5.0 && git push origin v0.5.0
```

发布工作流会构建 Windows（NSIS 安装程序 + 便携版 zip）、macOS（dmg，x64 + arm64）和 Linux
（AppImage、deb）安装包，并附加到 GitHub Release。目前安装包还没有代码签名。另有一个独立的 `store`
任务构建 Microsoft Store 安装包（`.appx`），作为工作流产物保存，供上传到 Partner Center（由它签名）；
包标识取自仓库变量 `APPX_IDENTITY_NAME`、`APPX_PUBLISHER` 和 `APPX_PUBLISHER_DISPLAY_NAME`。

NSIS 安装程序和 Microsoft Store 安装包会在文件上添加“用 Posemark 打开”，在文件夹及文件夹空白处添加
“用 Posemark 打开文件夹”。Store 版扩展跟随 Windows 显示语言（英文或简体中文），并支持 Windows 11
新版右键菜单。打开文件夹时它显示在侧边栏，打开文件时它显示在编辑器中；如果 Posemark 已在运行，
由正在运行的实例接收请求，为每个路径打开一个新窗口。便携版 zip 不添加右键菜单项。
如果安装或更新 Store 版后资源管理器的菜单没有刷新，请重启资源管理器，或注销后重新登录。

构建 Store 安装包需要 Windows、Visual Studio C++ 生成工具和 Windows SDK。`pnpm dist:store`
会自动编译原生扩展、添加其包注册信息，并检查生成的 AppX 中 DLL 架构、COM 注册和现有文件关联是否一致。
`pnpm test:shell` 直接测试实际的 DLL，不安装任何包，也不改动已安装的应用。Store 版右键菜单要求
Windows 10 1809 或更高版本；原生扩展必须与目标架构一致。

当前使用 Electron **45.0.0**（Chromium 156，Node 22）。

![编辑器](docs/screenshots/zh-CN/light.png)

就地编辑表格——点击表格，看到的是网格，而不是竖线：

![表格编辑](docs/screenshots/zh-CN/table-edit.png)

在任意单元格上右键，即可调整行、列和对齐方式：

![表格菜单](docs/screenshots/zh-CN/table-menu.png)

单元格在获得焦点前显示渲染后的行内 Markdown：

![表格单元格格式](docs/screenshots/zh-CN/table-cells.png)

编辑中的代码块：围栏标记保持可见，代码保持高亮：

![代码编辑](docs/screenshots/zh-CN/code-edit.png)

编辑中的公式和图表块——公式是一个输入框，渲染结果显示在下方；图表保留源码，并在下方重新渲染：

![公式输入框](docs/screenshots/zh-CN/math-field.png)

![图表实时预览](docs/screenshots/zh-CN/diagram-live.png)

图片也一样——图片显示在你正在编辑的 `![]()` 那一行下方：

![图片实时预览](docs/screenshots/zh-CN/image-live.png)

把图片文件拖到编辑器上：

![拖放提示](docs/screenshots/zh-CN/drop-hint.png)

点击图片出现缩放框（写入文件的是 `![alt|320](pic.png)`）：

![图片缩放](docs/screenshots/zh-CN/image-resize.png)

单独一行的 `[TOC]` 会变成可点击的目录块；`[^ref]` 脚注渲染为上标数字，脚注内容集中显示在文末：

![目录](docs/screenshots/zh-CN/toc.png)

![脚注](docs/screenshots/zh-CN/footnotes.png)

在文件树中右键任意项，可以新建文件 / 新建文件夹 / 重命名 / 移到回收站：

![文件树菜单](docs/screenshots/zh-CN/tree-menu.png)

![代码块](docs/screenshots/zh-CN/code.png)

![Night 主题](docs/screenshots/zh-CN/night-code.png)

![偏好设置](docs/screenshots/zh-CN/prefs.png)

## 已实现的功能

**编辑（实时预览）**

- ATX / setext 标题（每一级有各自的字体排版）、分隔线、引用、无序/有序列表
- 加粗、斜体、删除线、`==高亮==`、`H~2~O`、`X^2^`、行内代码、链接（方括号和 URL 隐藏）
- 引用式链接：只要存在 `[label]: url` 一行，`[text][label]` 和单独的 `[label]` 就会渲染为链接；
  定义行变暗显示，`Ctrl`+点击可以像普通链接一样打开
- **表情短代码**：`:smile:` 渲染为 😄（使用 GitHub 的名称）；输入 `:` 加几个字母会弹出自动补全列表
- **GitHub 风格提示块**：以 `> [!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]` 或 `[!CAUTION]`
  开头的引用会带上图标、标签和彩色竖条，编辑器和所有导出格式中都是如此（`段落 › 提示块` 可包裹选区）
- **严格模式**开关（偏好设置 › Markdown）：关闭时，不带空格的 `#标题` 也算作标题，与 Typora 相同；
  **导出时保留单个换行**会把编辑器中的换行带进导出结果
- 任务列表，复选框可点击（`- [ ]` / `- [x]`）
- 围栏代码块用 Shiki 渲染，可选行号和自动换行；在语言后加 `{2,4-6}`
  （```` ```js {2,4-6} ````）可以高亮这些行
- 光标进入代码块后，它会还原成源码，**代码仍保持语法高亮**（JS/TS、Python、JSON 使用 CodeMirror
  的语言解析器，其他语言使用我们自己的配色）
- GFM 表格渲染为真正的表格，**点击或把光标移入后会变成可编辑的网格**。段落 › 表格（`Ctrl+T`）
  先让你选大小：在方格面板上指到想要的大小后点击，或用方向键调整后按 `Enter`（默认 3 列 2 行，
  最多 10 × 8）。在网格里：在单元格中直接输入，
  `Tab` / `Shift-Tab` 在单元格间移动，`Enter` 跳到下一行，在最后一个单元格按 `Tab` 追加一行，
  `Esc` 把光标移到表格下方。每次按键都会写回 Markdown 源码（竖线会被转义），在单元格内按 `Ctrl+Z`
  可撤销编辑。右键任意单元格（或点击提示行末尾的 `⋮`）可以操作行列：在上方/下方插入行、删除行、
  在左侧/右侧插入列、删除列，以及左对齐/居中/右对齐——每项操作都会改写 Markdown，包括分隔行。
  鼠标悬停在某一行上会出现行手柄：点击选中该行，`Shift`+点击可选多行，然后复制、剪切或按
  `Delete` 删除；剪切或复制的行粘贴回来时仍是行。每一列上方也有列手柄，用法相同，选中的是整列，
  粘贴回来时仍是列，插在当前列的右边。**按住手柄拖动可以把这一行或这一列
  （或选中的多行多列）移到蓝线所在的位置**，表头行不动。同一个菜单里的上移、下移、左移、右移，或 `Alt`+方向键，把选中的
  行或列移动一位，没有选中时移动光标所在的行和列（macOS 上选中行列后按键才生效）。
  升序排序、降序排序按光标所在的列给各行排序：数字按数值比，空单元格排最后，表头不动。
  **拖动某一列的右边线可以调整列宽**：宽度写成分隔行里横线的个数，一个横线代表正文宽度的 1%
  （`| ---------- | -------------------- |` 就是 10% 和 20%）。Pandoc 也把它读作列宽，其他 Markdown
  工具会忽略它。渲染后的表格和导出结果都按这个宽度显示；菜单里的“恢复默认列宽”回到按内容自适应。
  各行竖线上下对齐的表格（格式化工具排过的）不按这个规则解读。**按住鼠标从一个单元格拖到另一个单元格，可以选中
  两者之间的一块单元格**（只在一个单元格内拖动仍是选文字）；`Shift`+点击或 `Shift`+方向键扩展选区，
  三击选中单个单元格，拖到表格边缘停住会自动滚动。按 `Delete` 清空选中的单元格，复制和剪切会把它们
  以 Markdown 表格行和 HTML 表格两种格式放进剪贴板，在选区内右键有"复制""剪切""清空单元格"。
  **粘贴按单元格进行**：本应用复制的单元格、来自表格软件或网页的表格、制表符分隔的文本、Markdown
  表格行，都会从光标所在单元格（或选区左上角）开始逐格填入，行列不够时表格自动补上，内容比选区小时
  会重复填满选区。在单元格里按 `Ctrl+A` 先选中这一格的文字，再按一次选中整张表的所有单元格（右键菜单里
  也有"选择全部单元格"）；选中单元格后，菜单里的删除行、删除列和对齐会作用于整个选区。格式命令（加粗、斜体、行内代码等）在表格里同样可用：在单元格里作用于选中的文字；
  选中单元格、行或列后，作用于其中每个有文字的单元格，再执行一次则去掉标记。方向键走到
  单元格文字的尽头后会进入相邻的单元格，在表头上方或最后一行下方则离开表格。没有在输入的单元格显示渲染后的行内 Markdown
  （`**加粗**`、`` `代码` ``、`$x^2$`、`==高亮==`），一旦单元格获得焦点就显示原始源码。
- 用 KaTeX 渲染行内公式 `$…$` 和块级公式 `$$…$$`——`$$` 块打开时是一个**公式输入框**：TeX
  在等宽输入框中，渲染出的公式显示在下方虚线之下，每次按键都会更新。按 `Esc` 或 `Ctrl/Cmd+Enter`
  离开输入框，光标移到公式块之后。
- ` ```mermaid ` 块渲染为图表——编辑时也一样：源码在上，图表在短暂停顿后在下方重新渲染，
  语法错误显示在预览区，不会替换你的文本。` ```sequence `（js-sequence-diagrams 语法）和
  ` ```flow `（flowchart.js 语法）块会被转换成 Mermaid，以同样的方式绘制。
- **图表外观**：Mermaid 跟随编辑器主题（深色主题使用 Mermaid 的深色主题），主题中的 CSS
  变量可以像 Typora 一样覆盖它——`--mermaid-theme`、`--mermaid-font-family`、
  `--mermaid-sequence-numbers: on`、`--mermaid-flowchart-curve: linear`——同样的选项也在
  偏好设置 › Markdown › 图表 中。**右键图表**可以另存为 SVG 或 PNG、复制为 PNG，或复制 SVG 代码。
- **公式扩展**：除 `$…$` / `$$…$$` 外，还支持 `\(…\)` 行内和 `\[…\]` 行间定界符以及
  ` ```math ` 围栏；已加载 mhchem（`\ce{H2O}`），并默认启用 `physics` 宏包中适配 KaTeX 的子集
  （`\dv`、`\pdv`、`\abs`、`\norm`、`\bra`、`\ket`、`\braket`、`\expval`、`\vb`、
  `\va`、`\grad`、`\curl` 等）。
- **公式编号**（偏好设置 › Markdown › 公式）：不编号、AMS 风格（`equation` / `align` /
  `gather` 环境以及带 `\label` 的公式），或给所有行间公式编号。`\label{eq:x}` 配合
  `\eqref{eq:x}` / `\ref{eq:x}`——无论写在公式内还是正文中——都会显示编号（在编辑器中可点击，
  在导出结果中是锚点链接）。
- 相对图片路径基于当前文档解析；图片就地渲染，编辑 `![]()` 那一行时，图片显示在源码下方
  （alt 文本作为图注；路径无法解析时显示 `缺失：…` 面板）
- **把图片文件拖到编辑器上**，它会被复制到文档的图片文件夹（默认 `assets/`，重名时自动改名），
  并在放下的位置插入 `![name](assets/name.ext)`；没有打开文件时放到 `Pictures/posemark`。
  拖动过程中会显示虚线框标出放置区域。**拖入视频或音频文件**会插入
  `<video controls src="…">` / `<audio controls src="…">`，并就地渲染为播放器。
- **图片插入方式**（偏好设置 › 图片）：复制到图片文件夹、保留原始路径，或直接上传。
  图片文件夹可以相对于文档（`assets`、`${filename}.assets`），也可以是绝对路径；front matter
  中的 `typora-copy-images-to: ./img` 可以为单个文件覆盖该设置。写入的路径默认是相对路径
  （`./` 前缀和 URL 编码都有开关）；front matter 中有 `typora-root-url: /path` 时，`/images/x.png`
  基于该根目录解析，在其下新插入的图片会写成 `/…` 形式的站点根路径。
- **`<img>` 标签与 Markdown 图片用法相同**：`<img src="a.png" width="320">` 和
  `style="zoom:50%"`（Typora 写入的格式）按指定尺寸渲染，无论是行内还是单独一行；缩放手柄会改写
  `width` 属性，正在编辑的行下方的实时预览也会显示它们
- **右键已渲染的图片**可以：打开、在资源管理器中显示、复制图片 / 路径、缩放 25 / 50 / 75 % 或原始大小、
  上传（需已设置上传服务）、把文件移动或复制到其他文件夹、把网络图片下载到图片文件夹、删除（文件移到
  回收站，Markdown 一并删除）；还有 **移动所有图片到… / 复制所有图片到…**（网络图片会先下载）和
  **上传所有本地图片**，都在一步撤销内完成对文档的改写。同样的批量命令也在 `格式 › 图片` 下。
- **图片上传服务**：PicGo-Core（`picgo upload`）、PicList（其 HTTP 服务），或任意自定义命令——
  以文件路径为参数，每行输出一个 URL；偏好设置 › 图片 中有“测试上传”按钮，会上传一张 1×1 的 PNG
  并显示返回的 URL
- **点击图片即可缩放**：出现缩放框和角落手柄，拖动时锁定宽高比缩放，宽度以 `![alt|320](pic.png)`
  写入 Markdown。拖动时按住 **Shift** 可解除宽高比锁定，写入 `![alt|320x140](pic.png)`
  （两个属性都会进入导出的 `<img>`）。双击图片则跳到它的 `![]()` 源码。
- **查看大图**：点击图片后出现的框上有一个放大按钮（右键菜单中也有 **查看大图**，或点击正在编辑的
  `![]()` 行下方的图片）。图片以原始分辨率铺满窗口；用工具栏、`Ctrl`+滚轮或 `+` / `-` / `0` /
  `F` 缩放，拖动平移，`Esc` 关闭。
- YAML front matter 保持可见，但视觉上弱化
- 源代码模式（`Ctrl+/`）以等宽字体显示原始 Markdown，并带语法高亮：标题按级别显示不同字号，
  代码围栏和 front matter 带底色，引用带竖条，行内代码、链接、任务标记以及所有标记符号都显示为灰色
- **链接可用**：点击渲染后的链接（或在源码中 `Ctrl`+点击）时，`http(s)` / `mailto` 在系统浏览器中打开，
  相对路径的 `.md` 在编辑器中打开（有 `#anchor` 时跳到该位置），其他相对路径文件用默认应用打开，
  `#foo` 滚动到对应标题
- **`[TOC]`** 会变成由其下方标题生成的目录块；点击条目即可跳转（`## Title {#custom-id}`
  形式的自定义锚点在目录块和导出的 HTML 中都有效）
- **脚注**：`[^label]` 渲染为上标数字，点击跳到脚注内容；`[^label]: text` 行变暗显示并带 `fn n`
  标记——导出时脚注会集中到 `<section class="footnotes">` 中，并带返回链接
- **粘贴截图**（剪贴板中有图片时按 `Ctrl+V`）会保存到 `assets/` 并插入，与拖放文件相同
- 输入时的**智能标点**：`--` → —，`...` → …，直引号 → 弯引号；在代码中和行首不转换
  （所以 `---` 仍是分隔线）。可在偏好设置中关闭。
- **自动补全括号**：`(`、`[`、`{`（以及关闭智能标点时的引号）会自动补上右半边，输入右半边时直接跳过，
  退格会删除空的一对。Markdown 标记也会成对：`*`、`_`、`` ` `` 和 `$` 自动补全
  （输入 `**` 得到 `**|**`），有选区时输入 `*`、`_`、`~`、`=`、`^`、`` ` `` 或 `$` 会包裹选区。
  两项都可以在 偏好设置 › 编辑器 中关闭。
- **智能粘贴**：剪贴板中的富文本（网页、Word、Google Docs、其他编辑器）在 `Ctrl+V` 时会转换为
  Markdown（标题、列表、表格、代码、链接、图片、提示块等）。从代码编辑器复制的内容会被识别并原样粘贴；
  `Ctrl+Shift+V` 始终粘贴纯文本。
- 在表格单元格中按 `Shift+Enter` 插入 `<br>`，而不是结束该单元格

**工作区**

- 打开文件 / 打开文件夹，可展开折叠的文件树，快速打开（`Ctrl+P`），最近文件
- **文件树排序和筛选**（`⋯` 按钮或侧边栏右键菜单）：自然排序 / 按名称 / 按修改时间 / 按创建时间，
  升序或降序，显示隐藏文件，显示图片，显示所有文件类型（其他文件用默认应用打开）
- **图片查看**：图片会列在文件树中；点击后在文档区显示图片，文档仍在后台保持打开，未保存的修改也还在。
  可适应窗口或显示实际大小，`←` / `→` 切换文件夹中的其他图片，“插入到文档”会把它插入到光标处，
  `Esc`（或打开任意文档）返回。显示期间图片在磁盘上被修改时会自动更新
- **监视文件夹**：在应用外部新建、重命名或删除的文件会反映到文件树中；如果打开的文档在磁盘上被改写，
  会就地重新加载（如果你有未保存的修改，则改为给出提示）
- **在别处编辑过的图片会从磁盘重新显示**：监视文件夹内的图片被修改后立即更新；文件夹外的图片在你切回
  窗口时检查。视图 › 重新加载图片（或图片右键菜单中的“重新加载图片”）可以强制刷新
- **在文件夹中搜索**（`Ctrl+Shift+F`，搜索标签页）：结果按文件分组并带行号，可切换区分大小写 /
  全字匹配 / 正则表达式；点击结果会打开文件并选中匹配处
- **文件树操作**：右键某一项（或侧边栏空白处）可以新建文件、新建文件夹、重命名（`F2`）、
  移到回收站（`Del`）、在文件资源管理器中显示、复制路径。重命名在原位进行，保留扩展名，不会覆盖已有文件，
  打开的文档也会跟着改名
- **在文件树中拖放**可以把文件或文件夹移到另一个文件夹（从不覆盖）；**创建副本**（`Ctrl+D`）生成
  `name copy.md`；**撤销上一次文件操作**（文件树获得焦点时按 `Ctrl+Z`，或用右键菜单）可以撤销最近一次
  重命名、移动、创建副本或新建文件；方向键 / `Enter` / `Home` / `End` 在树中移动，`→` / `←`
  展开和折叠文件夹
- **文件列表模式**（`☰` 按钮、`Ctrl+Shift+4`，或 偏好设置 › 外观 › 侧边栏）：把文件夹下所有笔记
  平铺成一个列表，最新的在前，并显示所在子文件夹和日期
- **固定文件夹**：在 `⋯` 菜单中固定当前文件夹，它会一直排在 `文件 › 打开最近文件` 和快速打开
  （`Ctrl+P`，它也会列出文件夹之外的最近文件）的最前面。偏好设置 › 通用 中可以完全停止记录最近的文件和文件夹。
- **大纲面板**：标题按层级嵌套并可折叠（每个文件的折叠状态会被记住），筛选框可以缩小列表并高亮匹配项，
  `☰` 按钮可以把它平铺显示；光标所在的标题会被标出并保持在可见范围内
- 查找 / 替换（`Ctrl+F`、`Ctrl+H`），支持正则 / 区分大小写 / 全字匹配；跳转到行（`Ctrl+G`）
- **字数统计**：状态栏显示字数和字符数（以及“已选 n 字”）；点击它或按 `Ctrl+Shift+W` 打开面板，
  可以看到文档和选区的字符数（含/不含空格）、行数、段落数和阅读时间（阅读速度可在偏好设置中配置）
- 自动保存、未保存标记、打开其他文件前提示保存
- **未保存草稿备份**：有未保存修改的文档会在每次编辑后片刻镜像到应用的 `drafts/` 文件夹，保存后删除，
  因此崩溃或强制关机都不会丢失内容；`文件 › 恢复未保存的草稿…`（偏好设置 › 通用 中也有）会列出留下的草稿
  并提供预览，可以恢复到窗口中或丢弃
- **多窗口**：`Ctrl+Shift+N` 打开新窗口（每个窗口一个文档，与 Typora 相同），`Ctrl+Tab` /
  `Ctrl+Shift+Tab` 在窗口间切换，窗口菜单会列出所有窗口；带文件再次启动时会在新窗口中打开它。
  `Ctrl+Shift+T` 重新打开最近关闭的文件。
- **启动行为**（偏好设置 › 通用 › 启动）：新建空白文档、恢复上次的文件夹、恢复上次的文件和文件夹，
  或始终打开固定文件夹
- 专注模式、打字机模式、宽屏模式、缩放、全屏、窗口置顶

**输出**

`文件 › 导出 › 网站…` 把一个已保存的 Markdown 文件夹转成书籍式的阅读网站。导出前可以编排章节、
编辑封面并预览效果。输出内容包含本地图片、附件、渲染好的图表和公式字体；双击 `index.html`
即可离线阅读，也可以把整个文件夹上传到任意静态托管服务。长篇书籍使用一个可搜索的目录菜单。
适用范围和验证方式见 [网站导出说明](src/renderer/site-export/README.md)。

- 导出 HTML（自包含：主题 CSS、高亮配色、KaTeX CSS 及其字体、渲染好的图表都内联在文件中）、
  **无样式 HTML**（只有基本标记），以及 **图片 (PNG)**——把整篇文档渲染成一张图，宽度可配置
- 导出 PDF（通过隐藏窗口和 Chromium 的 `printToPDF` 渲染，因此与页面显示一致）：纸张大小
  （A3/A4/A5/B5/Letter/Legal/Tabloid，或自定义如 `148x210 mm`）、横向、页边距、页眉和页脚
  （`左 | 中 | 右`，可用 `${title}`、`${author}`、`${today}`、`${pageNo}`、`${pageCount}`
  及任意 front matter 键）、每个 `#` 标题前分页，并把 front matter 中的 `title` / `author` /
  `description` / `keywords` 写入 PDF 的文档属性
- HTML 选项：可折叠的大纲侧边栏（纯 CSS 实现）；可在 `<head>` 和 `<body>` 中追加原始 HTML，
  同样支持 `${…}` 变量
- 偏好设置 › 导出：导出主题、默认导出文件夹、导出后打开文件 / 在文件夹中显示；
  `文件 › 导出 › 使用上次设置导出`（`Ctrl+Alt+E`）会按上次的格式导出到上次的文件夹，不弹对话框
- **front matter 可以为单个文档覆盖导出设置**：`export-theme`、`pdf-paper`、
  `pdf-landscape`、`pdf-margin`（`20` / `20 15` / `上 右 下 左`，单位 mm）以及 `pdf-margin-top` 等、
  `pdf-header`、`pdf-footer`、`pdf-h1-page-break`、`html-outline`、`html-head` / `html-body`
  （支持 `|` 块标量）、`image-width`
- **项目设置**：文件夹里的 `posemark.yml`（或 `posemark.yaml`）对其中及子目录下的所有文档生效，
  相当于整个项目的默认 front matter，键名也和 front matter 一样（`export-theme: night`、`pdf-paper: A4`、
  `image-folder: images/${filename}`、`preserve-line-breaks: true`、`wechat-accent: "#d4380d"` 等；
  偏好设置里的 camelCase 键名也能用）。优先级：偏好设置 → `posemark.yml` → 文档的 front matter → 命令行。
  从文档所在目录往上查找，遇到含 `.git` 的目录为止，文件改动后自动重新读取。只接受文档、渲染和导出
  相关的设置；个人设置（界面语言、编辑器主题、字号等）和图片上传设置会被拒绝，clone 下来的仓库无法借此
  执行任何程序。「文件 › 项目设置…」打开该文件（没有时创建一份带注释的模板）；状态栏的 ⚙ 表示正在使用，
  有被忽略的行时显示为琥珀色，YAML 无法解析时显示为红色（此时整个文件都不生效）；偏好设置里会标出被它覆盖的项
- 复制为 HTML、复制为 Markdown
- **复制到微信公众号**（`Ctrl+Alt+C`，编辑器右键菜单中也有）——见下文
- **复制为 UBB** / `文件 › 导出 › UBB（BBCode）`——见下文

### 复制到微信公众号

公众号会丢掉所有样式表，所以普通的富文本复制粘贴过去只剩没有样式的文字。这个命令只用**内联样式**
重建整篇文档，并以 `text/html` 格式放到剪贴板上（纯文本格式中放的是 Markdown 源码，方便粘贴到纯文本编辑器）。

- 每个元素都从一套适配公众号的精简样式中获得 `style` 属性，配色取自你当前使用的主题；
  不使用 `class`、`id`、`<style>` 和 `href`。
- 样式可以在 **偏好设置 › 公众号** 中配置，旁边有**实时预览**：
  它在不带样式表的框架中，对当前打开的文档（或内置示例）运行真实的复制流程，可切换手机或桌面宽度。
  可调整的有：配色主题卡片（跟随编辑器，或任意浅色主题——深色主题会回退到 Default）、强调色、
  二级标题样式（竖条 / 下划线 / 色块 / 普通）、字号、行高、字间距和段间距、两端对齐、首行缩进、
  代码语言标签，以及参考链接列表。
- 代码块的高亮颜色以 `<span>` 上的内联 `color` 保留。
- 表格会重建为带可见边框、表头底色和单元格内边距的样式。
- 本地图片以 `data:` URI 嵌入（公众号无法读取 `file://`）；网络图片保持不变。
- **公式块和 mermaid 图表会转成 PNG 图片**——否则公众号编辑器会显示原始的 KaTeX span，并丢掉
  `<svg>`。它们在屏幕外窗口中绘制一次，并固定为 CSS 尺寸，所以行内公式仍保持行内大小。
- 公众号内的链接无法点击，所以每个链接保留文字并加上上标编号，文末附上真实 URL 的参考链接列表。

![复制到微信公众号](docs/screenshots/zh-CN/wechat.png)

上图：**偏好设置 › 公众号**，样式设置旁边是当前文档的手机实时预览——与放到剪贴板上的是同一份不带样式表的片段。

注意事项：公众号会去掉部分元素的 `border-radius`，并改写 `<table>` 的宽度；较宽的代码块依赖
`overflow-x: auto`，应用内的编辑器支持它，但手机端预览的滚动效果可能不太理想。凡是需要远程托管的功能
（图片上传、图床）都不会尝试。

### 复制为 UBB（BBCode）

用于论坛：`文件 › 导出 › 复制为 UBB` 把文档转成 BBCode 放到剪贴板，粘贴到论坛编辑器的纯文本 / 代码模式；
`文件 › 导出 › UBB（BBCode）` 把同样的文本存成 `文件名.ubb.txt`，不会覆盖同名的 `.txt` 文档（也支持“使用上次设置导出”和 `posemark export -f ubb`）。

- 标题转成加大 `[size]` 的粗体，列表转成 `[list]` / `[list=1]`（支持嵌套，任务项显示为 ☐ / ☑），引用和
  GitHub 提示块转成 `[quote]`，代码块转成 `[code]` 且内容原样保留，链接转成 `[url]`，脚注写成 `[1]` 并在文末
  列出；页内链接（目录、脚注标记）只保留文字。公式按 TeX 原文输出（`$…$`，块级公式放进 `[code]`），mermaid
  图表输出源码。正文里形如标签的文字（`[b]`）会插入零宽空格，论坛会照原样显示。
- **论坛类型**（偏好设置 › 导出 › UBB）：*Discuz!*（默认，支持 `[table]`、`[hr]`、高亮，行内代码用
  `[font=Consolas]`）或 *通用 BBCode*，适用于 phpBB 等（`[size]` 用百分比，表格改成 `[code]` 里对齐的文本）。
- **图片 URL 前缀**：论坛读不到本地文件。设置了前缀（如 `https://example.com/images/`）后，项目根目录
  （`posemark.yml` 所在的文件夹，没有项目时为文档所在文件夹）下的本地图片会换成“前缀 + 相对路径”——
  把文件夹原样上传，链接就能用。不在这个文件夹下的图片，以及没设前缀时的所有本地图片，保留本地路径，
  状态栏会提示有几张需要手动上传。
- 项目和文档级设置：在 `posemark.yml` 或 front matter 里写 `ubb-dialect: bbcode`、
  `ubb-image-base: https://…`、`ubb-code-lang: true`（命令行用 `--set ubb-dialect=bbcode`）。

**界面语言**：English 或简体中文（偏好设置 › 通用 › 语言，或跟随系统）。菜单、对话框、偏好设置、
提示消息和编辑器提示都已翻译；切换后立即生效。英文原文就是翻译的键（`src/main/locales/zh-CN.js`），
带值的消息用 `{name}` 占位。

**主题**：Default、Night、Pixyll、Whitey、Newsprint——都是普通的 CSS 变量文件，可以把你自己的主题放进
`src/renderer/styles/themes/`。

- **跟随系统深色模式**（偏好设置 › 外观）：分别为浅色和深色各选一个主题，编辑器会随操作系统切换；
  此时主题菜单修改的是当前生效的那一个。
- **自定义 CSS**，无需改动应用：`主题 › 打开主题文件夹`（或偏好设置中的按钮）会打开用户主题文件夹，
  用法与 Typora 相同。`base.user.css` 追加到所有主题之后，`<theme>.user.css` 追加到对应主题之后，
  完整的 `<name>.css` 会作为一个独立主题出现在主题菜单中（文件以 `/* dark */` 开头即标记为深色主题）。
  导出时也会应用这些覆盖样式。修改在重新选择主题或重新加载窗口后生效。

## 命令行

安装后的应用同时也是命令行工具（由 `src/main/cli-args.js` 解析参数；开发时
`pnpm exec electron . …` 接受同样的参数）：

```bash
posemark notes/                 # 文件夹在侧边栏打开，文件在编辑器中打开
posemark -n todo.md             # 总是新开窗口
posemark --wait draft.md        # 窗口关闭后才返回（git：core.editor="posemark --wait"）
posemark export a.md b.md -f pdf -o out/      # html | html-plain | pdf | png | wechat | ubb
posemark export a.md --theme night --paper Letter --landscape --margin "18 14" --set html-outline=true
posemark --help
```

`export` 在隐藏窗口中渲染，默认把结果写到每个源文件旁边；`-o` 可以指定一个文件（仅一个输入时）
或一个文件夹。选项与文档可用的 front matter 键相同，所以 `--set key=value` 接受其中任意一个。
打开文件时会复用正在运行的 Posemark，导出时从不复用。
文件上方的 `posemark.yml` 和在编辑器里一样生效（`--no-project` 可忽略它）；它无法解析时，该文件不会被导出，
退出码为 1。

把 `posemark` 加入 PATH 的方式：Windows 安装程序中有一页专门用于此（把 `bin\posemark.cmd`
所在文件夹加入用户或系统 PATH，卸载时会移除）；macOS 上使用 文件 › 安装 “posemark” 命令行工具，
它会把 `Contents/Resources/bin/posemark` 链接到 `/usr/local/bin`；deb 包会安装 `/usr/bin/posemark`；
AppImage 和便携版 zip 需要自己为可执行文件设置别名。Store（MSIX）版声明了应用执行别名
（`build/appx/extensions.xml`），所以从 Store 安装后即可直接使用 `posemark`。

## 不用点鼠标也能验证

主进程有几种验证模式（都是开发用的参数，不是面向用户的功能）：

```bash
# 渲染一次 samples/demo.md 并保存截图
pnpm exec electron . samples/demo.md --screenshot=tmp/shot.png --wait=4000

# 运行所有编辑器命令并打印结果文档
pnpm exec electron . samples/demo.md --selftest

# 通过真实流程生成导出的 HTML + PDF
pnpm exec electron . samples/demo.md --export-test=tmp/exp

# 生成公众号片段，去掉所有样式表后渲染，检查计算后的样式，
# 并打印实际放到剪贴板上的内容
pnpm exec electron . samples/demo.md --wx-test=tmp/wx
```

`POSEMARK_DEBUG=1` 把渲染进程的控制台输出转发到终端，`POSEMARK_DUMP=1|2|3` 分别输出语法树 /
可见行文本 / 块级组件，`POSEMARK_SCROLL=<px>` 在截图前滚动页面。`POSEMARK_JS=<script>`
在截图前执行渲染进程代码，`POSEMARK_CLIP=<script>` 执行一段返回 `{ x, y, width, height }`
（CSS 像素）的代码，只截取该区域；`POSEMARK_TYPE=<text>` 向编辑器输入真实的按键（智能标点的输入处理就是这样验证的）。

本 README 中的截图都由真实应用生成——界面改动后请重新运行：

```bash
pnpm build && pnpm exec electron docs/tools/readme-shots.cjs --lang=zh  # 中文界面，生成 docs/screenshots/zh-CN/ 下的全部截图
pnpm build && pnpm exec electron docs/tools/readme-shots.cjs --lang=zh prefs code  # 只生成其中几张
pnpm build && pnpm exec electron docs/tools/readme-shots.cjs            # 英文版 README 用的截图，生成到 docs/screenshots/
```

它使用临时配置目录、示例文档（中文用 `samples/demo.zh-CN.md`，英文用 `samples/demo.md`）的临时副本以及网站示例笔记
（`website/tools/我的笔记/` 或 `website/tools/Notes/`），不会影响正在运行的 Posemark 及其设置。

## 快捷键

| 操作 | 按键 |
| --- | --- |
| 新建 / 打开 / 保存 / 另存为 | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| 新建窗口 / 下一个、上一个窗口 / 重新打开已关闭的文件 | `Ctrl+Shift+N` / `Ctrl+Tab`、`Ctrl+Shift+Tab` / `Ctrl+Shift+T` |
| 快速打开 | `Ctrl+P` |
| 查找 / 替换 | `Ctrl+F` / `Ctrl+H` |
| 源代码模式 | `Ctrl+/` |
| 专注模式 / 打字机模式 | `F8` / `F9` |
| 一至六级标题 / 段落 | `Ctrl+1…6` / `Ctrl+0` |
| 加粗 / 斜体 / 代码 / 删除线 / 高亮 | `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+\`` / `Alt+Shift+5` / `Ctrl+Shift+H` |
| 插入链接 / 图片 | `Ctrl+K` / `Ctrl+Shift+I` |
| 表格 / 代码块 / 公式块 | `Ctrl+T` / — / `Ctrl+Shift+M` |
| 侧边栏 / 大纲 / 搜索 / 文件 / 文件列表 | `Ctrl+Shift+L` / `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` / `Ctrl+Shift+4` |
| 字数统计面板 | `Ctrl+Shift+W` |
| 在文件夹中查找 / 粘贴为纯文本 | `Ctrl+Shift+F` / `Ctrl+Shift+V` |
| 打印 | `Ctrl+Alt+P` |
| 使用上次设置导出 | `Ctrl+Alt+E` |
| 复制到微信公众号 | `Ctrl+Alt+C` |
| 重命名 / 创建副本 / 移到回收站 / 撤销文件操作（文件树） | `F2` / `Ctrl+D` / `Del` / `Ctrl+Z` |

## 尚未实现（以及原因）

- 编辑渲染后公式的*内部*（在 KaTeX 渲染树中选取子表达式）——公式输入框编辑的是整段 TeX，不是结构化编辑。
  表格、代码、mermaid 和图片现在都可以就地编辑。
- Pandoc 导出（docx / EPUB / LaTeX）和自定义导出命令；Chromium 自带之外的拼写检查词典。
- 严格模式只放宽了标题规则；列表缩进仍遵循 GFM。
- 标签页：每个窗口一个文档，与 Typora 相同（`Ctrl+Tab` 切换的是窗口）。

## 许可证

[MIT](LICENSE)
