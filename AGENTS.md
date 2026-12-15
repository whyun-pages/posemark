# AGENTS.md

## 发布新版本

以补丁版本 `X.Y.Z` 为例，按顺序完成：

1. 确认要发布的改动都已合并到 `main`，本地 `main` 与 `origin/main` 一致。
2. 版本号：`package.json` 的 `version` 改为 `X.Y.Z`；`README.md` 中的 `git tag vX.Y.Z && git push origin vX.Y.Z` 示例同步改掉。
3. 商店文案（仓库内）：
   - `docs/store/listing.zh-CN.md` 和 `docs/store/listing.en-US.md`：顶部表格“此版本中的新增功能 / What's new”一行的版本号，以及同名小节里“用于 X.Y.Z 更新提交。 / Text for the X.Y.Z update.”的版本号和代码块里的更新文案。两种语言内容要对应，只写用户能感知到的变化。这段文案也是 GitHub Release 的说明（见第 6 步），可用 `node docs/store/release-notes.cjs` 预览。
   - 新增 `docs/store/update-X.Y.Z.md`：复制上一版的文件，改版本号、本次涵盖的内容和指向上一版的链接。
4. **Partner Center 导入 CSV（仓库外，容易漏）**：`apply-posemark-microstore/listingData-9PPSNFZN20LQ-1152921505702282930.csv`。
   - 这个目录在 `.gitignore` 里，改动不会出现在 `git status` / `git diff` 中，发版提交也不包含它，必须单独处理。
   - 把 `ReleaseNotes` 一行的 `zh-cn`、`en-us` 两列换成第 3 步的更新文案，与 listing 文件逐字一致。
   - 保持原格式：带 BOM 的 UTF-8，记录之间用 CRLF，单元格内换行用 LF，含换行的单元格用双引号包住。只改这两个单元格，不要用会重写整表的 CSV 工具（如 `Export-Csv`）保存。
   - 改完重新解析，确认总行数不变、除这两格外没有其它单元格变化。
5. 校验与测试：`node docs/store/prepare-update.cjs`（检查各字段字数和截图，并在已忽略的 `release/store-X.Y.Z/` 生成可直接粘贴的文件）、`pnpm test`、`pnpm build`。
6. 提交并发布：在 `main` 上提交 `chore: release Posemark X.Y.Z`，推送 `main`，再打标签 `vX.Y.Z` 并推送。标签会触发 `.github/workflows/release.yml`：它先检查标签与 `package.json` 版本一致、listing 的更新文案是为这个版本写的，然后构建 GitHub Release（Windows / macOS / Linux 安装包）和 `Posemark-vX.Y.Z-store` 构建产物（`.appx`）。安装包都上传后，`notes` 任务用 `docs/store/release-notes.cjs` 把两种语言的更新文案和下载说明写进 Release 正文，不需要再手动补。
7. 等 Release 工作流全部成功后，在 Partner Center 手动提交：下载 `Posemark-vX.Y.Z-store` 解压得到 `Posemark-X.Y.Z-x64.appx`（包版本 `X.Y.Z.0`），为 Posemark（Store ID `9PPSNFZN20LQ`）新建提交、替换程序包，导入第 4 步的 CSV 或分别粘贴两种语言的更新文案。
