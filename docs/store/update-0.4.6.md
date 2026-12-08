# Posemark 0.4.6 商店更新资料

本次更新的中文（中国）和 English (United States) 文案分别在 [listing.zh-CN.md](listing.zh-CN.md#此版本中的新增功能) 和 [listing.en-US.md](listing.en-US.md#whats-new-in-this-version) 的“此版本中的新增功能”部分。内容包括：在目录树中显示图片，点击后在文档区域查看（左右方向键切换、适应窗口/原始大小、插入到文档）；图片在其他软件中修改后自动刷新，表格中的图片也一样，并新增“视图 > 重新加载图片”；复制到微信公众号时 SVG 图片转为 PNG、长图完整复制、修复图片放错位置；行内代码和高亮文字在选中时显示选中颜色。商店的产品说明、功能、搜索词和截图可沿用上次提交。[0.4.5 商店更新资料](update-0.4.5.md)

发布标签为 `v0.4.6`。在 GitHub Actions 的 Release 工作流中下载 `Posemark-v0.4.6-store` 构建产物，解压得到 `Posemark-0.4.6-x64.appx`，包版本应为 `0.4.6.0`。在 Partner Center 中为 Posemark（Store ID `9PPSNFZN20LQ`）创建新提交，替换程序包，导入 `apply-posemark-microstore` 中的 CSV，或分别粘贴两种语言的更新文案。签名包安装验收和 WACK 可按 [仓库待办](../../TODO.md) 核对。提交后可在 Partner Center 查看认证和发布进度。
