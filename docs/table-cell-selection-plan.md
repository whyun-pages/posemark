# 表格单元格区域选择改造方案

> 状态：草案 v1（2026-12-24）　对应 issue：[#29](https://github.com/whyun-pages/posemark/issues/29)　基线：`main` 2d0213c（Posemark 0.5.0）
> 第 3 节的五项决定已于 2026-12-24 按建议确认。第一期（PR 1–3 的内容）合在一个 PR 里（#30），已于 2026-12-24 合并进 `main`。第二期（PR 4–5 的内容）同样合在一个 PR 里（#31），已于 2026-12-25 合并进 `main`。下文 4.1–4.3 已按第二期的实际行为更新。两期都还没有随版本发布（最新版本是 0.5.0）。

## 1. 现状

表格的编辑网格在 `src/renderer/blocks.js` 的 `EditableTableWidget.toDOM` 里，相关样式在 `src/renderer/styles/editor.css`，表格源码的解析和序列化在 `src/renderer/table-source.js`。

| 能力 | 现状 |
|---|---|
| 单元格内选文字、点击定位光标 | 有。每个单元格是独立的 `contentEditable`（`makeCell`） |
| 整行选择 | 有（#20）。行手柄点击、拖动、Shift+点击；状态是 `rows = { anchor, head }`，只有行号 |
| 整行复制 / 剪切 / 删除 / 粘贴 | 有。`copyRows`、`deleteRows`、`pasteRows`，私有剪贴板格式 `application/x-posemark-table-rows` |
| 跨单元格拖选 | **没有**。选区出不了按下时所在的单元格 |
| 单元格级高亮 | 没有，只有 `tr.md-row-selected` 整行样式 |

拖不出选区的原因分两种：

- **表格还没打开编辑时**：`bindClick` 在 `mousedown` 里 `preventDefault()` 并立即把渲染表格换成编辑网格，按下时的 DOM 已被替换。
- **已在编辑时**：单元格的 `mousedown` 只记录点击坐标 `clickAt`，没有拖选逻辑；拖动监听 `onDrag` 只在行手柄按下后生效，而且只算行号。

## 2. 目标和非目标

**目标**

- 按住鼠标从一个单元格拖到另一个单元格，选中两者之间的矩形区域并高亮。
- 选区可以复制、剪切、清空，并能粘贴回表格。
- 单元格内选文字、点击编辑、行手柄选行、右键菜单、Tab / Enter 移动的现有行为不变。

**非目标（本方案不做）**

- 合并单元格。Markdown 表格没有这个语法。
- 不连续的多块选区（Ctrl+点击）。
- 整列选择和列手柄、拖动行列排序。可另开 issue。

## 3. 需要确认的决定

每项给出建议和理由，依据是对 prosemirror-tables、CKEditor 5、Obsidian、Typora、Notion 的调研。

| # | 问题 | 建议 | 理由 |
|---|---|---|---|
| 1 | 什么时候从"选文字"切换成"选单元格" | 鼠标按住并移进**另一个**单元格时切换；按下时不拦截 | prosemirror-tables 的做法。单元格内选文字和点击定位完全不受影响 |
| 2 | 和现有行选择的关系 | 合成一套状态：`sel = { anchor: {r, c}, head: {r, c}, rows }`。从行手柄开始的选择带 `rows: true` | prosemirror-tables、CKEditor 都是一套矩形选区。两套并存时，右键菜单、剪贴板、清除时机都要判断两次 |
| 3 | Delete / Backspace 的含义 | 单元格区域：清空内容，不删行。行手柄选中的整行：保持现在的删行 | 别家区域选择一律是清空；删行是 #20 已上线的行为，不改 |
| 4 | 表头行能否进选区 | 可以。清空和剪切只动内容，所以没有"表头不能删"的限制 | 行选择里表头已用 `-1` 表示，沿用即可 |
| 5 | 复制写什么格式 | `text/plain` 写 Markdown 表格行，`text/html` 写 `<table>`，另加私有格式 `application/x-posemark-table-cells`（二维数组） | 和 `copyRows` 一致。Excel、Word 优先读 `text/html`，所以粘到外部软件不受影响 |

第 5 项的备选是 `text/plain` 写制表符分隔文本。好处是粘到纯文本框里更干净，代价是和行复制不一致，粘回 Markdown 源码时不是表格语法。

## 4. 交互规格

### 4.1 鼠标

- 在单元格 A 按下左键并拖动：鼠标仍在 A 内时是原生文字选择；移进同一表格的单元格 B 时，提交 A 的编辑，焦点交给网格容器，清掉文字选区，选中 A 到 B 的矩形。
- 切换后再拖回 A：保持单元格选区，此时只选中 A 一格。
- 鼠标移出表格：选区终点取离鼠标最近的单元格。
- Shift+点击单元格：从当前聚焦的单元格（或已有选区的起点）选到被点击的单元格。
- 松开鼠标后选区保留。点击表格外、点击某个单元格、按 Esc 都会取消选区。
- 在未打开的渲染表格上按下并拖动：表格打开后拖选接着进行，做法和行手柄现在的 `pendingCell.rows` 一样。
- 三击单元格：选中这一格本身（第二期）。单独一格复制出来是它的文字，不带表格语法。
- 拖动时鼠标停在表格可见区域的边缘：表格自动向那个方向滚动，选区跟着延伸；离边缘越远滚得越快（第二期）。行手柄拖选同样适用，只是不横向滚动。

### 4.2 键盘（选区存在、焦点在网格容器上时）

| 按键 | 行为 |
|---|---|
| Delete / Backspace | 清空选区内所有单元格，一次撤销可恢复 |
| Ctrl+C / Ctrl+X | 复制 / 剪切（剪切 = 复制后清空） |
| Ctrl+V | 粘贴，见 4.3 |
| Shift+方向键 | 移动选区终点，起点不动 |
| 方向键 | 取消选区，光标进入终点旁边的单元格 |
| Esc / Enter | 取消选区，光标进入终点单元格 |
| Ctrl+Z / Ctrl+Y | 撤销 / 重做 |
| 其他字符键 | 不响应（和现在的行选择一致） |

光标在单元格里编辑时（第二期）：Shift+方向键先按原样选文字；选区的活动端已经到了文字尽头（左右方向），或者上下没有别的行时，再按就选中当前格和相邻的那一格。那个方向没有相邻单元格时不做任何事。

### 4.3 粘贴

第一期只处理本应用复制出来的单元格（私有格式），超出表格的部分丢弃。第二期之后的行为：

- **来源**按顺序识别：本应用复制的单元格（私有格式）→ 剪贴板 HTML 里的 `<table>`（Excel、网页）→ 制表符分隔的文本（表格软件）或 Markdown 表格行。
- 以选区左上角为起点逐格覆盖；没有选区时以光标所在单元格为起点。
- **自动加行加列**：内容超出表格右边或下边时，表格补上缺的列和行。
- **平铺**：选区比内容大时，内容循环重复直到填满选区。内容比选区大时整块粘入。
- **选中单元格时粘贴普通文字**：当作一格内容，填满整个选区。
- **光标在单元格里、剪贴板只有一格内容**（或普通文字）：照旧作为文字插到光标处。本应用复制的单独一格例外，它覆盖整格。
- 粘贴后选中被覆盖的区域，整个操作（包括新加的行列）是一步撤销。
- 剪贴板里是整行（现有的行格式）时，仍按现在的逻辑插入新行。

外部表格的单元格只取文字：换行变成 `<br>`，加粗、链接等格式不保留，合并单元格按它在 HTML 里实际出现的格子算。

### 4.4 右键菜单

- 在选区内右键：保留选区，菜单顶部是"复制""剪切""清空单元格"。
- 在选区外右键：取消选区，菜单和现在一样。
- 插入行列、删除行列、对齐仍作用于被右键的单元格。结构改动后网格会重画，选区随之取消。

### 4.5 显示

- 选中的单元格加类名 `md-cell-selected`，背景用 `var(--selection)`，和整行选中的颜色一致。
- 选区存在时隐藏原生选区的颜色，沿用现有 `md-rows-selected` 那条规则的做法。

## 5. 技术方案

### 5.1 状态

把 `rows` 换成 `sel`：

```js
// anchor 是选区起点，head 是拖到的位置；r 为 -1 表示表头
// rows 为 true 表示从行手柄选的整行：c 覆盖所有列，Delete 是删行
let sel = null; // { anchor: { r, c }, head: { r, c }, rows: boolean }
```

`rowRange()`、`rowSelected()`、`clearRows()`、`selectRows()` 改成基于 `sel` 的 `rect()`、`cellSelected(r, c)`、`clearSel()`、`select(anchor, head, rows)`。行选择的对外行为和类名 `md-row-selected` 不变，现有集成测试应当原样通过。

### 5.2 拖选

- 单元格 `mousedown`（左键、无修饰键）记录 `press = { r, c }`，不调用 `preventDefault()`。
- 复用已挂在 `document` 上的 `onDrag`：`press` 存在且左键按住时，用 `document.elementFromPoint` 找鼠标下的单元格；找不到就按坐标取最近的行和列。得到的单元格与 `press` 不同，就调用 `select(press, cell, false)`。
- `onDragEnd` 清掉 `press`。
- 未打开的表格：`EditableTableWidget` 外层那个 `mousedown` 监听在 `pendingCell` 上加一个标记，`toDOM` 里据此直接设好 `press`。

### 5.3 剪贴板

- `onClipboard` 现在只在 `rows` 存在时接管。改成 `sel` 存在时接管，再按 `sel.rows` 分到 `copyRows` 或新的 `copyCells`。
- 为了让系统的复制、剪切保持可用，行选择现在会建一个覆盖这些行的真实 DOM 选区，单元格选区沿用这个办法。

### 5.4 纯函数放进 `table-source.js`

便于单元测试，不依赖 DOM：

| 函数 | 作用 |
|---|---|
| `cellRect(anchor, head)` | 算出 `{ top, left, bottom, right }` |
| `serializeCells(model, rect)` | 区域转 Markdown 表格行；含表头时带分隔行 |
| `clearCells(model, rect)` | 清空区域，返回是否有改动 |
| `pasteCells(model, at, cells, fill)` | 从 `at` 起覆盖，表格不够大就加行加列；给了 `fill`（选区）就从选区左上角起平铺填满。返回实际覆盖的区域 |
| `parseCellsText(text)` | 制表符分隔的文本或 Markdown 表格行转成二维数组；不是表格返回 `null` |

### 5.5 撤销

清空、剪切、粘贴都用 `commit({ annotations: isolateHistory.of('full'), userEvent })` 提交，和 `deleteRows`、`pasteRows` 现在的写法一样，保证各自是独立的一步撤销。

## 6. 分期和拆分

每个 PR 都能单独合并、单独发布，不需要功能开关。

| 期 | PR | 内容 | 主要文件 | 规模 |
|---|---|---|---|---|
| 一 | PR 1 | 纯重构：`rows` 换成 `sel`，行为不变 | `blocks.js` | 小 |
| 一 | PR 2 | 拖选、Shift+点击、高亮、Delete 清空、复制、剪切、Esc、方向键、右键菜单三项 | `blocks.js`、`table-source.js`、`editor.css`、`zh-CN.js` | 中 |
| 一 | PR 3 | 粘贴本应用的单元格（4.3） | `blocks.js`、`table-source.js` | 小 |
| 二 | PR 4 | 粘贴时自动加行加列、平铺填充、识别外部表格（HTML / 制表符分隔） | `blocks.js`、`table-source.js` | 中 |
| 二 | PR 5 | 拖到边缘时自动滚动；光标在单元格边缘时 Shift+方向键开始选择；三击选中当前格 | `blocks.js` | 小 |

第一期合完就可以关闭 #29。第二期建议另开 issue 跟踪。

PR 2 合并而 PR 3 未合并的这段时间，复制出来的单元格粘回表格会变成一段 Markdown 文字塞进单个单元格。所以 PR 2 和 PR 3 应当在同一个版本里发布。

## 7. 测试

**单元测试**（`test/table-source.test.mjs`，`pnpm test`）

- `cellRect`：起点在终点的右下、同一格、含表头。
- `serializeCells`：单元格里有 `\|`、`<br>`、行内格式；含表头时带分隔行。
- `clearCells`、`pasteCells`：越界裁剪、列数不齐、空剪贴板。

**集成测试**（`test/editor-interaction.integration.cjs`，`pnpm test:interaction`）

参照现有的 `t.handle()`，新增 `t.dragCells(from, to)` 和 `t.cells()`（读出带 `md-cell-selected` 的单元格）。用例：

- 拖选单行多列、多行多列、含表头。
- 在单个单元格内拖动只选中文字，不出现单元格选区。
- 拖出去再拖回起始单元格，只选中一格。
- 在未打开的渲染表格上直接按下拖选。
- Delete 清空后撤销；剪切后撤销；复制后粘到另一位置。
- Shift+点击、Shift+方向键扩展；方向键、Esc 取消。
- 右键选区内外的菜单内容。
- 回归：行手柄的全部现有用例、Tab / Enter 移动、搜索命中表格内容（#19）。

**手工检查**

- 浅色、深色主题下的高亮颜色。
- 很宽、需要横向滚动的表格。
- 复制后粘到 Excel、Word、记事本的结果。
- 中文输入法输入过程中拖选。

## 8. 风险

| 风险 | 应对 |
|---|---|
| 重构动到已上线的行选择 | PR 1 不带任何新行为，以现有集成测试全部通过为合并条件 |
| 切换时丢失正在输入的内容 | 切换前先调用 `commit()`。输入法组合输入期间不切换 |
| 搜索命中的高亮和选区冲突 | `select()` 开头调用 `clearHit()`，和 `selectRows` 现在一样 |
| 表格图片的拖拽崩溃问题复发（PR #28） | 不改 `-webkit-user-drag: none` 和 `img.draggable = false`；手工检查里加一项"从含图片的单元格开始拖选" |
| 表格重画后选区指向不存在的行列 | `render()` 里统一清掉选区，和现在清掉行选择一样 |

## 9. 文档和文案

- 新增界面文字（"清空单元格"等）要在 `src/main/locales/zh-CN.js` 里补翻译，`test/i18n.test.mjs` 会检查。
- 表格底部提示条的文字是否加上"拖动选择单元格"，待定。
- `docs/screenshots/table-cells.png` 及 `zh-CN` 下的同名截图，功能合并后视情况重拍。
