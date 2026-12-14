# Posemark 0.4.8 商店更新资料

本次更新的中文（中国）和 English (United States) 文案分别在 [listing.zh-CN.md](listing.zh-CN.md#此版本中的新增功能) 和 [listing.en-US.md](listing.en-US.md#whats-new-in-this-version) 的“此版本中的新增功能”部分。内容包括：代码块支持行高亮（在语言名后写 `{2,4-6}`，编辑区、HTML/PDF 导出和复制到微信公众号都生效）；代码高亮改用与 VS Code 相同的语法规则（Shiki）；修复复制到微信公众号后代码块缩进和空行丢失。商店的产品说明、功能、搜索词和截图可沿用上次提交。[0.4.7 商店更新资料](update-0.4.7.md)

发布标签为 `v0.4.8`。在 GitHub Actions 的 Release 工作流中下载 `Posemark-v0.4.8-store` 构建产物，解压得到 `Posemark-0.4.8-x64.appx`，包版本应为 `0.4.8.0`。在 Partner Center 中为 Posemark（Store ID `9PPSNFZN20LQ`）创建新提交，替换程序包，导入 `apply-posemark-microstore` 中的 CSV，或分别粘贴两种语言的更新文案。签名包安装验收和 WACK 可按 [仓库待办](../../TODO.md) 核对。提交后可在 Partner Center 查看认证和发布进度。
