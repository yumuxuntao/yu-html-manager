# HTML Vault · 随身 HTML 管理器

专为手机端打造的 HTML 集成管理与极速查看应用：从各大 AI 应用、微信/QQ、浏览器或文件管理器点击「用其他应用打开 / 分享」即可**立即查看并永久保存**，并支持**绑定各大 AI 应用对话实现下次免选类自动归档**。

## 核心特性

- **全应用「其他应用打开 / 分享」无缝接入**
  - 原生 Android `AndroidManifest.xml` 注册 `ACTION_VIEW`、`ACTION_SEND`、`ACTION_SEND_MULTIPLE`（支持 `.html` / `.htm` / `.xhtml` / `.mhtml` / `.mht`、微信 `.html.1` 缓存及 AI 直接分享 HTML 代码文本），附带可开关的 `HtmlFallbackOpenAlias` 兼容微信/QQ 未知二进制流。
  - 收到外部文件第一时间抢读 `content://` 落盘至私有目录并入「未分类」，杜绝临时权限失效与丢稿。
- **各大 AI 应用对话三级自动绑定（零选类步骤）**
  - 内置 11 款主流 AI 应用（DeepSeek、ChatGPT、Claude、Gemini、豆包、Kimi、通义千问、腾讯元宝、文小言、Poe、Perplexity）及微信/QQ/浏览器/文件管理识别。
  - **L1 精确对话 ID / 链接指纹** → **L2 AI 应用 + 关键词/文件名规则** → **L3 当前置顶活跃对话通道**（解决部分 AI App 导出不带对话 ID 的痛点，且自动防范微信转发穿透误触发本机 L3）。
  - 命中规则后直接静默归类全屏查看，仅浮出 4 秒可撤销/改类轻提示。
- **通用 HTML 全兼容与安全隔离查看**
  - 自动编码识别（`BOM → 严格 UTF-8 → <meta charset> → GB18030`）、MHTML 提取、残缺片段自动包装、内联 CSS/JS/Canvas/SVG/KaTeX/ECharts 支持。
  - 严格隔离沙箱（禁止 `allow-same-origin` 与 `allow-top-navigation`），支持移动端/桌面视口切换、源码查看、离线全文搜索与 JSON 全量备份恢复。
- **三套差异化移动端 UI 实时热切换**
  - **素笺 Zen Paper**：温润纸感极简阅读文档流
  - **流光 Spatial Glass**：现代柔光悬浮玻璃 + 纯 CSS 语义封面视觉画廊
  - **方格 Bento Studio**：Swiss 1px 模块化看板，首屏 1 步直控活跃 AI 通道

## 快速运行与测试

```bash
npm install
npm run dev      # 启动本地开发与手机端预览（内置多 AI Intent 模拟器）
npm test         # 运行 41 项 Vitest 自动化测试
npm run build    # TypeScript 校验 + 生产构建
```

## 打包 Android APK

### 方式一：GitHub Actions 自动云端打包（无需本地安装 Android SDK）
将本仓库推送至 GitHub，`.github/workflows/build-android.yml` 会自动安装 JDK 17 与 Android SDK 并编译输出 `app-debug.apk`（在 Actions Artifacts 中直接下载安装）。

### 方式二：本地构建（需本机安装 JDK 17 + Android SDK）
```bash
npm run cap:sync
cd android
./gradlew assembleDebug
```
生成的安装包位于 `android/app/build/outputs/apk/debug/app-debug.apk`。
