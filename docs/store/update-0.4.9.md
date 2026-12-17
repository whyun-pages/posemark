# Posemark 0.4.9 商店更新资料

本次更新的中文（中国）和 English (United States) 文案分别在 [listing.zh-CN.md](listing.zh-CN.md#此版本中的新增功能) 和 [listing.en-US.md](listing.en-US.md#whats-new-in-this-version) 的“此版本中的新增功能”部分。内容包括：表格整行选择（行手柄，可复制、剪切、删除整行）；搜索、跳转到行和大纲定位到表格单元格；修复有表格或公式时全选后无法复制、右键后选区消失；代码高亮换用 Oniguruma 引擎，复杂语言首次着色的卡顿减少，并修复代码块首行偶尔着色不完整。商店的产品说明、功能、搜索词和截图可沿用上次提交。[0.4.8 商店更新资料](update-0.4.8.md)

发布标签为 `v0.4.9`。在 GitHub Actions 的 Release 工作流中下载 `Posemark-v0.4.9-store` 构建产物，解压得到 `Posemark-0.4.9-x64.appx`，包版本应为 `0.4.9.0`。在 Partner Center 中为 Posemark（Store ID `9PPSNFZN20LQ`）创建新提交，替换程序包，导入 `apply-posemark-microstore` 中的 CSV，或分别粘贴两种语言的更新文案。签名包安装验收和 WACK 可按 [仓库待办](../../TODO.md) 核对。提交后可在 Partner Center 查看认证和发布进度。
