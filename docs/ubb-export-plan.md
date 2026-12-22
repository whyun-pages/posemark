# 导出 UBB（BBCode）开发方案

> 状态：已实现 P1、P2 和图片 URL 前缀（2026-12-21，见第 10 节）　适用版本：Posemark 0.4.10 之后

## 1. 目标

把当前 Markdown 文档转换成论坛用的 UBB / BBCode 文本，主要用在 Discuz! 这类论坛，也兼顾通用的 phpBB 风格 BBCode。提供两个入口：

- **复制为 UBB**：直接复制到剪贴板，用户粘贴到论坛编辑器的"纯文本 / 代码模式"。这是主要用法。
- **导出 UBB 文件**：保存成 `.txt`，可以走"用上次的设置导出"和命令行 `posemark export -f ubb`。

## 2. 总体思路：复用渲染结果，走 DOM 转换

现有的"复制到公众号"（`src/renderer/wechat.js`）已经用了这个模式：先调用 `renderFragment()` 得到 HTML，再遍历 DOM 做二次转换。UBB 也这样做。

```
Markdown 源文本
  └─ renderFragment(src, { docPath })      // 现有：markdown-it 加所有插件
       └─ host.innerHTML = html
            └─ htmlToUbb(host, options)     // 新增：遍历 DOM，输出 UBB 文本
                 └─ 规整空行 / 转义 → string
```

**为什么选 DOM，而不是直接写一个 markdown-it 的渲染器：**

- 提示块（alerts）、脚注、宽松标题、emoji、KaTeX、任务列表、表格、Markdown 里夹带的 HTML，这些都已经在 `renderFragment` 里处理好了。走 DOM 可以全部直接复用，前端一套规则，不用为每个插件的 token 再写一遍。
- 用户自己写的 `<b>`、`<br>`、`<img>` 这类 HTML 也能一并转换。
- 和 wechat.js 结构一致，以后维护的人容易看懂。

转换函数写成纯函数，只用到 `nodeType / tagName / getAttribute / childNodes / textContent` 这几个接口，方便在 node 里写单元测试（见第 7 节）。

## 3. 元素映射表（Discuz! 方言，默认）

| Markdown / HTML | UBB 输出 | 说明 |
|---|---|---|
| `h1`–`h6` | `[size=6][b]…[/b][/size]`，h1→6、h2→5、h3→4，h4 及以下用 `[b]` | 论坛没有标题标签，用字号加粗模拟 |
| `p` | 文本，段落之间空一行 | |
| `br` | 换行 | |
| `strong` / `b` | `[b]` | |
| `em` / `i` | `[i]` | |
| `del` / `s` | `[s]` | |
| `u` / `ins` | `[u]` | |
| `mark` | `[backcolor=yellow]` | 通用方言下退化为 `[b]` |
| 行内 `code` | `[font=Consolas]…[/font]` | Discuz 没有行内代码标签 |
| 代码块 `pre > code` | `[code]…[/code]` | 内容原样保留、不转义；可选在前面加一行语言名 |
| `blockquote` | `[quote]…[/quote]` | |
| GitHub 提示块 | `[quote][b]Note[/b]\n…[/quote]` | |
| `ul` / `ol` | `[list][*]…[/list]` / `[list=1]` | 支持嵌套；`ol start=n` 只能忽略 |
| 任务列表 | `☐` / `☑` 加文字 | |
| `a` | `[url=href]text[/url]`；文字和链接相同时用 `[url]href[/url]` | 页内锚点 `#…`（目录、脚注回链）去掉链接，只留文字 |
| `img` | `[img]src[/img]`；有宽高时用 `[img=w,h]` | 本地图片见第 5 节 |
| `table` | `[table][tr][td]…[/td][/tr][/table]`，表头用 `[b]` | 通用方言下改用 `[code]` 输出对齐的纯文本表格 |
| `hr` | `[hr]` | 通用方言下用一行 `————` |
| 数学公式 | 行内写成 `$tex$` 原文，块级写成 `[code]tex[/code]` | v1 不转图片 |
| mermaid 图 | `[code]源码[/code]` | v1 不转图片 |
| 脚注 | 正文里写成 `[1]` 文本，文末输出编号列表 | |
| front matter | 丢弃；可以选择用 `title` 输出一个标题行 | |
| 未知标签 | 只转换子节点，丢掉标签本身 | |

**方言（`ubbDialect`）**：

- `discuz`（默认）：支持 table、hr、backcolor、font。
- `bbcode`（phpBB / 通用）：只用 b/i/u/s/url/img/quote/code/list/size/color，不支持的元素按上表退化。

实现上用一张 `TAGS[dialect]` 映射表加少量退化分支，不要把 if 散落到各处。

## 4. 文本处理细节

- **空白**：`pre` 以外的文本按 HTML 规则把连续空白合并成一个空格；块级元素之间统一空一行，最后合并多余空行并去掉首尾空白。
- **转义**：UBB 没有通用的转义写法。正文中出现形如 `[b]`、`[url=` 这类**已知标签名**的方括号时，在 `[` 后面插入一个零宽空格（U+200B），防止被论坛当成标签解析。`[code]` 里的内容不处理。
- **HTML 实体**：直接用 DOM 取出的 `textContent`，实体已经解码，不会出现 `&amp;`。
- **换行符**：统一输出 `\n`；写文件时保持 UTF-8，不加 BOM。

## 5. 图片

论坛服务器访问不到本地路径。v1 的做法：

- `http(s)` 图片：原样输出。
- 本地或相对路径的图片：输出成 `[img]本地路径[/img]`，同时**统计数量并在状态栏提示**："N 张本地图片需要手动上传"，和公众号复制的 stats 提示方式一样。
- ~~后续可选：让用户在偏好设置里配置一个"图片 URL 前缀"，把相对路径拼成线上地址。v1 先不做。~~ 已提前做进 v1，见第 10 节。

## 6. 需要改动的文件

| 文件 | 改动 |
|---|---|
| `src/renderer/ubb.js`（新） | `htmlToUbb(root, opts)`、`buildUbb(src, { docPath, config })`，返回 `{ text, stats }` |
| `src/renderer/main.js` | `buildUbbText()`；`copyUbb()`（用 `window.ink.clipboardWrite` 写纯文本）；`exportAs` 增加 `ubb` 分支，payload 带 `text`；`EXPORT_NAMES` 增加 `ubb`；菜单分发增加 `export:ubb` 和 `export:copyUbb`；`window.__ink` 增加 `exportUbb()` 给命令行用；偏好设置的 Export 区增加方言、代码块语言行等选项 |
| `src/main/main.js` | `EXPORT_FORMATS.ubb = { name: 'UBB', ext: 'txt' }`；`exportDocument` 写文件时用 `payload.text ?? payload.html`；`runCliExport` 的扩展名表加 `ubb: 'txt'` 并加调用分支 |
| `src/main/menu.js` | Export 子菜单加 "UBB (BBCode)" 和 "Copy as UBB"；`EXPORT_LABELS.ubb = 'UBB'`（"用上次的设置导出"会显示这个名字） |
| `src/main/cli-args.js` | `FORMATS` 加 `'ubb'`，帮助文本会自动带上 |
| `src/main/locales/zh-CN.js` | 新菜单项和提示文案的中文 |
| `test/ubb.test.mjs`（新） | 见第 7 节 |
| `test/cli-args.test.mjs` | 增加 `-f ubb` 的用例 |
| README / website | 功能列表里加一行 |

可选：支持 front matter `ubb-dialect: bbcode` 覆盖偏好设置，接到 `resolveExportSettings` 里；命令行 `--set` 也能借此改方言。

## 7. 测试

- **单元测试 `test/ubb.test.mjs`**：`renderFragment` 依赖 shiki 和 `ctx`，在 node 里跑比较重，所以测试分两层：
  1. `htmlToUbb` 直接吃 HTML 字符串，用已有的 devDependency `@xmldom/xmldom` 以 `text/html` 模式解析后传入（先确认 0.9 版对 `<br>`、`<img>` 这类不闭合标签的容错是否够用；不够就在 ubb.js 里只依赖最小节点接口，测试里手搓节点，`wechat-style.test.mjs` 就是这么做的）。
  2. 映射表里每一行写一个用例：嵌套列表、表格两种方言、代码块不转义、零宽空格转义、页内锚点去链接、本地图片计数、空行规整。
- **集成**：`main.js` 已有 `--export-test=<dir>` 自检，在里面加一步 `exportUbb()`，写出 `export.ubb.txt`。
- **人工验证**：找一个 Discuz! X3.5 测试站（或本地 docker），把一份覆盖所有元素的样例文档粘进去，看预览效果。

## 8. 工作量和分期

| 阶段 | 内容 | 预估 |
|---|---|---|
| P1 | `ubb.js` 核心转换（Discuz 方言）+ 单元测试 | 1 天 |
| P1 | 菜单 / 复制 / 导出文件 / "用上次的设置导出" / 中文文案 | 0.5 天 |
| P1 | 命令行 `-f ubb`、自检加一步 | 0.5 天 |
| P2 | `bbcode` 方言、偏好设置项、front matter 覆盖 | 0.5 天 |
| P3（可选） | 图片 URL 前缀；公式和 mermaid 转图片（需要图床，暂不做） | 待定 |

## 9. 待确认

1. 主要目标论坛是哪家（Discuz!、NGA、phpBB、其他）？不同论坛的 `size` 取值范围和支持的 `table`、`font` 等标签有差别，决定默认方言。
2. 主要入口用"复制"还是"导出文件"？方案默认两个都做，"复制"放在前面。
3. 本地图片 v1 只提示不处理，是否可以接受？

## 10. 实现记录（2026-12-21）

做了 P1、P2，以及原本放在 P3 的图片 URL 前缀。和上面方案不同或方案没写到的地方：

- **图片 URL 前缀**：设置项 `ubbImageBase`。偏好设置 › 导出 › UBB 里填写，也能写在 `posemark.yml`（`ubb-image-base`）或 front matter 里；只接受 http(s) 地址，不能带空格和方括号。
  - 有项目时，本地图片按"相对项目根目录（`posemark.yml` 所在文件夹）的路径"拼到前缀后面；没有项目时相对文档所在文件夹。这样把文件夹原样上传，链接就对得上。
  - 不在这个目录下的图片，以及没设前缀时的所有本地图片，保留本地路径，状态栏提示"N 张本地图片需要手动上传"。
  - 前缀适合放在项目设置里：同一个项目的图片通常传到同一个地方。
- **三个设置项**：`ubbDialect`（discuz / bbcode）、`ubbImageBase`、`ubbCodeLang`。偏好设置、`posemark.yml`、front matter 都能设置，命令行用 `--set ubb-dialect=bbcode`。
- **公式原文**：`renderFragment` 渲染公式时在 KaTeX 最外层的 span 上加了 `data-tex`，UBB 转换从这里取 TeX。其他导出多了这一个属性，显示不受影响。
- **bbcode 方言的取舍**：标题字号按 phpBB 的百分比（150 / 130 / 115）；行内代码用反引号；高亮退化为 `[b]`；分隔线用一行破折号。
  - 没有表格标签，表格画成 `[code]` 里的等宽文字表格。论坛不解析 `[code]` 里的标签，所以单元格只放纯文本：去掉加粗等格式，链接写成"文字 (网址)"，图片写成替代文字或网址。
- **导出文件名**：UBB 文件叫 `文件名.ubb.txt`。`.txt` 也是 Posemark 能编辑的文档，用这个名字才不会和原文件同名；另外导出目标和正在编辑的文档相同时一律不写（"用上次的设置导出"改为弹保存框，保存框里选了原文件就报错，命令行也报错）。
- **单元测试**：`renderFragment` 在 node 里可以直接跑，所以测试从 Markdown 一路测到 UBB，DOM 用 `@xmldom/xmldom` 解析，不用手搓节点。
- **第 9 节的待确认项**按默认处理：默认 Discuz! 方言；"复制"和"导出文件"两个入口都做；本地图片在没设前缀时只提示。
