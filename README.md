# yu-html-manager

> yu's html manager · 简洁克制的手机端 HTML 管理器

在任意 AI 应用、微信/QQ、浏览器或文件管理器中点击「用其他应用打开 / 分享」即可**立即查看并永久保存**，并支持**绑定各大 AI 应用对话实现下次自动归类**。

## 下载安装

前往右侧 **[Releases](https://github.com/yumuxuntao/yu-html-manager/releases)** 页面直接下载最新 Android 安装包（`.apk`）。

## 核心功能

- **全应用「其他应用打开 / 分享」即开即存**
  - 原生 Android 接管 `ACTION_VIEW`、`ACTION_SEND`、`ACTION_SEND_MULTIPLE`，覆盖 `.html` / `.htm` / `.xhtml` / `.mhtml` / `.mht`、微信 `.html.1` 缓存及直接分享的 HTML 代码，支持可开关的未知二进制流兜底打开。
  - 收到外部文件第一时间抢读落盘至私有目录，彻底避免临时权限失效与丢稿。
- **各大 AI 应用对话绑定（下次零选类自动归档）**
  - 内置 DeepSeek、ChatGPT、Claude、Gemini、豆包、Kimi、通义千问、腾讯元宝、文小言、Poe、Perplexity 及微信/QQ/浏览器识别。
  - 支持按对话链接/标识、关键词规则或当前应用默认会话自动归入对应分类（微信转发穿透自动防误归类），命中后直接打开并弹出 4 秒可撤销/改类轻提示。
- **全形态 HTML 兼容与隔离查看**
  - 自动编码识别（UTF-8 / UTF-16 / GB18030 / GBK）、MHTML 内联资源提取、残缺片段与独立 SVG 自动包装、Markdown 围栏与 HTML 实体还原、残留过期 CSP / 自动跳转清理。
  - 严格沙箱隔离（零 `allow-same-origin` / `allow-top-navigation`），内置页内查找（`Ctrl/Cmd+F`）、缩放、暗夜阅读滤镜、阅读进度记忆、同对话版本历史切换、批量整理与 JSON 备份恢复。
- **三套极简界面布局实时切换**
  - **极简列表（默认）**：宽屏左侧栏+右侧实景分栏，手机端清爽单栏。
  - **卡片画廊**：双列封面预览卡片流。
  - **工作台看板**：首屏直控常用 AI 自动归类开关与快捷分类。

## 本地开发

```bash
npm install
npm run dev      # 启动本地开发预览
npm test         # 运行 53 项自动化测试
npm run build    # 类型检查与构建
```
