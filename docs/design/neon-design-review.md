# HTML Vault · Neon 综合架构与设计审查报告

> 审查员：`@neon-reviewer`  
> 审查对象：`docs/design/` 全部 6 份设计文档（3 份架构 + 3 套前端 UI）  
> 核心标准：**高效、简洁、无冗余、真实可用、零致命坑**。  
> 总体结论：**整体架构方向扎实、务实度高（尤其对 Android 沙箱与 WebView 限制有清醒认知），但存在 6 处跨文档契约冲突、7 项必须修复的 P0/P1 兼容与安全隐患、以及 6 处可砍削的过度设计。完成以下收敛修正后即可直接动工。**

---

## 一、跨文档契约冲突（动工前强制统一）

当前 6 份文档并行产出，存在多处接口/命名/生命周期分叉，**动工前必须锁定以下唯一真源（Canonical Contract）**：

### 1. 接收保存生命周期冲突（核心架构级）
- **冲突点**：`arch-core-html-storage.md` 将未命中绑定的 HTML 停留在内存态 `pendingIncoming`，等 `commitIncoming()` 才落库；而三套 UI 方案均承诺「打开瞬间先永久保存（兜底入未分类）+ 背景全屏渲染，下滑关闭 Sheet 绝不丢稿」。
- **裁决（采纳三套 UI 的「先落盘、后归类」）**：
  1. 收到有效 HTML 后**立即永久落盘并写入默认分类（`inbox` 未分类）**，随即打开查看器渲染。
  2. 命中 L1/L2/L3：原地更新 `categoryId` + 规则 `hitCount`，弹出 **4000ms 轻提示**（支持撤销回未分类 / 改类）。
  3. 未命中：保持文档已在未分类永久保存，仅在查看器上方弹出半屏 `ClassifyBindSheet(docId)`，用户下滑关闭或强杀 App **零丢稿**，且大幅简化控制器状态机（无需维护未入库半成品态）。

### 2. `IncomingHtmlPayload` 三份架构文档不对齐
- **冲突点**：`core-arch` 用 `id / nativeTempPath / fileName / sizeBytes / referrer`；`ai-binder` 用 `payloadId / displayName / referrerPackage / rawHtml / contentHash`；`android-native` 用 `captureId / vaultPath / byteLength / sha256 / originalUri / headSnippet`。同时，`core-arch` 目录用 `inbox/` + `docs/<id>/raw.<ext>`，而 `android-native` 用 `blobs/<captureId>.raw`。
- **裁决**：
  - **存储路径唯一化**：原生收件落盘 `filesDir/html_vault/inbox/<captureId>.raw`，JS 确认后原子移至 `filesDir/html_vault/docs/<docId>/raw.bin`（或按原扩展名 `raw.<ext>`），统一废除 `blobs/` 命名。
  - **两段类型解耦**：
    - `NativeIncomingEnvelope`（Kotlin → JS 桥接输出）：`captureId`, `receivedAt`, `action`, `nativeAbsPath`（用于 `convertFileSrc`）, `nativeRelPath`, `byteLength`, `sha256`, `mimeType`, `displayName`, `originalUri`, `uriAuthority`, `uriPath`, `referrerPackage`, `referrerConfidence`, `extraTitle`, `extraSubject`, `extraText`, `extraHtmlText`, `sniffVerdict`（仅 `ok | non-html | too-large`）。
    - `IncomingHtmlPayload`（`AppController.ingestIncoming` 统一入口，兼容 Android/Web/PWA/Simulator），经编码解码后产出 `DecodedIncoming` 再喂给 `resolveFingerprint()`，不再要求 `IncomingHtmlPayload` 自带 `rawHtml`/`contentHash`。

### 3. `AiConversationBinding` 字段与注册表 ID 冲突
- **冲突点**：
  - `core-arch` 用 `level: 'L1'|'L2'|'L3'` + `keywords` + `isActiveSession`；`ai-binder` 用 `matchType`（无 `level`）+ `titleContains` + `isActive` + `priority` + `expiresAt` + `disabledReason`。
  - `fe-glass` 将通义千问 ID 写成 `qwen`（`ai-binder` 为 `tongyi`），且 `qwen` 与 `qq` 缩写同为 `Q` 撞车；三套前端各自硬编码品牌色表。
- **裁决**：
  - 统一保留 `level: 'L1' | 'L2' | 'L3'`，**删除冗余的 `matchType`**（与 `level` 严格 1:1）；L2 统一字段：`titleKeywords?: string[]`、`filenamePattern?: string`、`urlContains?: string`；L3 保留 `isActive: boolean`（每 `appId` 最多 1 条）；保留 `disabledReason?: 'user_paused' | 'category_deleted' | 'superseded'`。
  - 所有 AI/中转来源 ID、名称、2 字母缩写、品牌色以 `src/core/binding/aiRegistry.ts` 为**唯一真源**（通义千问统一为 `tongyi` / `QW`，QQ 为 `qq` / `QQ`）。

### 4. 目录命名、CSS 作用域、控制器方法名统一
| 项 | 现状分叉 | 强制统一标准 |
| --- | --- | --- |
| 主题目录 | `src/themes/{zen,glass,bento}` vs `zen-paper` / `spatial-glass` vs `src/schemes/bento-studio` | **`src/themes/{zen,glass,bento}/`** + 公共功能组件抽到 **`src/shared/`** |
| `ThemeScheme` 枚举 | `'zen'\|'glass'\|'bento'` vs `'zen-paper'\|...` | **`'zen' \| 'glass' \| 'bento'`** |
| DOM 作用域属性 | `.theme-zen-paper[data-color-mode]` vs `[data-theme][data-scheme]` vs `[data-scheme].dark` | 根节点统一 **`data-scheme="zen\|glass\|bento"`** + **`data-color-mode="light\|dark"`** |
| 控制器核心方法名 | `ingestIncoming` vs `ingestIncomingHtml`；`commitIncoming` vs `confirmIncomingSave` vs `acceptIncoming`；`undoLastAutoSave` vs `undoAutoClassify/Bind/Route` | 统一对齐 `core-arch`：`ingestIncoming`、`classifyIncomingDoc`（替代 `commitIncoming`）、`undoLastAutoSave`、`reassignDocumentCategory`、`setActiveSessionBinding` |
| 自动归类 Toast 状态与时长 | `lastAutoSaveEvent` vs `lastAutoClassified/Bind/Route`；`4000ms` vs `4500ms` | 统一状态 **`lastAutoSaveEvent`**，默认 **`4000ms`**（交互/按住暂停） |
| 视口模式 | `mobile \| desktop` vs `移动 \| 适配 \| 桌面` | 统一 **`'mobile' | 'desktop'`**（两态最清晰；默认移动适配，桌面强制 1280px 缩屏/横滑） |

---

## 二、移动端真实兼容性与安全风险（P0 / P1 必改项）

### P0（阻塞级，动工前必须修正）

1. **【Android Manifest】`ACTION_SEND` 严禁声明 `mimeType="*/*"`**
   - **风险**：`arch-android-open-with.md` 在 `MainActivity` 的 `ACTION_SEND` / `ACTION_SEND_MULTIPLE` 中声明了 `*/*`，会导致用户在相册发照片、发视频、发音乐、发 APK 时系统分享面板全出现「HTML Vault」，严重污染系统分享体验。
   - **修复**：主 Activity 的 `ACTION_SEND` / `ACTION_SEND_MULTIPLE` **移除 `*/*`**，仅保留 `text/html`、`application/xhtml+xml`、`multipart/related`、`message/rfc822`、`text/plain`；将 `application/octet-stream`（`VIEW` 与 `SEND`）统一收归可开关的 `HtmlFallbackOpenAlias`。

2. **【安全与加载】`convertFileSrc()` 路径坑 + `iframe` 沙箱隔离补全**
   - **风险**：① `Capacitor.convertFileSrc()` 需要**文件绝对路径**，传入相对路径 `vaultPath` 会 404；② 严禁将 `convertFileSrc` URL 直接赋给 `<iframe src>`（会与宿主 `https://localhost` 同源风险）；③ `sandbox` 绝不可出现 `allow-same-origin` 或 `allow-top-navigation`；④ `<meta http-equiv="Content-Security-Policy">` 中的 `frame-ancestors` 被浏览器规范忽略，会刷控制台错误。
   - **修复**：原生返回 `nativeAbsPath` → JS 仅用于同源 `fetch(Capacitor.convertFileSrc(nativeAbsPath))` 读取原始字节 → 解码标准化后注入 **`sandbox="allow-scripts allow-forms allow-modals allow-downloads"`**（无 `allow-same-origin`、无 `allow-top-navigation`、移除裸 `allow-popups` 改由 `hv:link-click` 经用户确认外开）的 `srcdoc`（≤2MB）或 `Blob URL`（2–10MB）；严格离线 CSP 移除 `frame-ancestors`，补充 `style-src 'unsafe-inline' data: blob:` 与 `worker-src blob:`。

3. **【编码检测冲突】双端实现重复且优先级相反（会导致 UTF-8 误解成乱码）**
   - **风险**：`core-arch` 把 `<meta charset>` 排在严格 UTF-8 之前；但许多 AI/模板生成的 UTF-8 文件误写 `<meta charset="gbk">`，按 `<meta>` 优先会直接乱码。同时 Kotlin 和 TS 各写一套编码检测，维护双份易分叉。
   - **修复**：**Kotlin 仅做 L0 扩展名/MIME 黑名单 + L1 头部 8KB 二进制魔数/NUL 拦截，彻底移除 Kotlin 侧编码与 MHTML 嗅探**；TS 核心层唯一执行编码管线，优先级锁定为：**`BOM → 严格 UTF-8（fatal:true，含非 ASCII 时直接采信）→ <meta charset>（gbk/gb2312 映射 gb18030）→ gb18030 兜底`**。

4. **【并发竞态】Kotlin `pending_queue.json` 读写与 `isJsReady` 存在丢事件风险**
   - **风险**：`captureIntentAsync`（IO 线程）与 `markReady` / `drainPending` / `ackIncoming`（Capacitor 插件线程）并发操作 `pending_queue.json` 与 `isJsReady` 标志，冷启动大文件拷盘期间极易丢 Intent 或丢通知。
   - **修复**：`HtmlFileVault` 内所有对 `pending_queue.json` 与 `isJsReady` 的读写统一串行化（同一 `synchronized(queueLock)` 或单一顺序队列）；`drainPending()` 负责消费已落盘项，落盘完成时持锁判断 `isJsReady` 再触发 `notifyListeners`。

5. **【AI 绑定误吞漏洞】微信转发穿透不应触发用户的 L3 置顶会话**
   - **风险**：按 `arch-ai-conversation-binding.md`，微信转发的 DeepSeek HTML 穿透后 `appId='deepseek'`、`relayAppId='wechat'`，会命中用户本机 DeepSeek 的 L3 置顶会话，把别人发来的文件误归入自己的工作分类！
   - **修复**：① L3 规则匹配增加硬条件 **`!fp.relayAppId`**（中转来源只允许触发 L1 精确对话 ID 或 L2 关键词规则，绝不误触 L3 置顶会话）；② 当直接来源已是明确 AI App（非中转）时，L1 URL 提取仅匹配该 AI App 自身的 `urlPatterns`，防止对话正文引用其他平台链接导致 `conversationKey` 串台。

### P1（重要健壮性修正）

6. **【方案 B 缩略图不可行】`sandbox` iframe 跨域无法前端截屏**
   - **风险**：`ui-scheme-b-spatial-glass.md` 设计的“离屏截取 WebP/PNG 缩略图”在无 `allow-same-origin` 的 `<iframe>` 下被同源策略彻底阻断，原生另起 WebView 截屏则极重且易 OOM/执行恶意脚本。
   - **修复**：彻底取消像素截图，改为**纯 CSS 语义化 HTML 视觉封面**（从解析管线提取主题色/背景色、`<title>`/`<h1>`、内容特征徽标 `ECharts/Canvas/SVG/KaTeX/Table` 与迷你版式骨架），零 OOM、120fps、100% 离线确定。

7. **【标准化注入安全性 + Manifest 清单补齐】**
   - `normalizeHtml.ts` 注入 Storage Shim / viewport / CSP 时，**禁止用简单正则 `html.replace(/<head>/i, ...)`**（若 `<head>` 出现在 HTML 注释或 `<script>` 字符串内会破坏页面脚本）；需跳过注释与 `<script>`，或定位真实文档起始 `<head>` 标签。
   - `AndroidManifest.xml` 的 `<queries>` 补齐漏掉的 3 款 AI App（`com.baidu.newapp`、`com.poe.android`、`ai.perplexity.app.android`）；处理老旧文件管理器 `file://` URI 时显式捕获 `SecurityException / FileNotFoundException` 并引导用户改用「分享」入口。
   - PWA `public/manifest.webmanifest` 已声明 `POST /?share-target=1`，若启用 PWA 分享必须配齐轻量 Service Worker 拦截该 POST 并 `303` 重定向（否则必 404）。

---

## 三、过度设计砍削清单（守住简洁高效底线）

| # | 原始设计 | 砍削 / 精简方案 | 收益 |
| --- | --- | --- | --- |
| 1 | 双端（Kotlin + TS）重复做编码检测、MHTML/HTML 嗅探、文件名归一化 | **全部收口到 `src/core/html/`**；Kotlin 只做 L0/L1 二进制快速拦截 + 流式落盘 + 原始信号透传 | 减少 ~300 行 Kotlin，消灭逻辑分叉 |
| 2 | Android 端正文双写 IndexedDB（加 LRU 驱逐）+ 原生目录，配 4 种 `syncState` | **Android 端正文只存原生私有目录**，IDB `contents` 仅存 `searchText`；Web/PWA 端 IDB 存 `rawHtml` + `searchText`。辅以单文件原子 `meta/manifest.json` 防止清 WebView 缓存丢分类/绑定 | 省一半存储，消灭双写失步和 LRU 复杂度 |
| 3 | `AiConversationBinding` 中的 `priority` 手动权重、L3 复杂 TTL 选择器、剪贴板读取开关、方案 C 独立「冲突日志」与「规则单独导入导出」 | **首期全砍**：靠 `L1 > L2 > L3` + 特异度 + `updatedAt` 决胜；L3 仅留 ON/OFF + 切分类；备份走统一 JSON 备份；不碰 Android 12+ 剪贴板隐私弹窗 | 交互零心智负担，代码更干净 |
| 4 | `duplicatePolicy` 三档全局设置（`version / overwrite / separate`） | **默认固定最佳实践**：哈希完全一致不建重复副本（直接打开旧档）；同对话/同名不同哈希自动 `v2` 版本演进。不增加多余设置项 | 减少测试分支与用户困惑 |
| 5 | 方案 B 离屏 WebP 缩略图缓存 + `requestIdleCallback` 解码队列 | 改为基于元数据的**纯 CSS 语义封面组件**（直接随 `HtmlDocument` 元数据渲染） | 消灭最大移动端性能/安全隐患 |
| 6 | 三套 UI 各自实现查看器 iframe、源码抽屉、Intent 模拟器、备份弹窗、排障引导页 | 全部下沉至 **`src/shared/`**，通过 CSS 变量自适应三套主题 | 避免 3 倍重复代码，确保安全沙箱只有 1 份实现 |

---

## 四、三套前端 UI 方案点评与实现策略建议

### 4.1 综合对比

| 维度 | 方案 A「素笺 Zen Paper」 | 方案 B「流光 Spatial Glass」 | 方案 C「方格 Bento Studio」 |
| --- | --- | --- | --- |
| **风格差异度** | 暖纸质极简阅读流（iA Writer / Bear） | 现代柔光视觉卡片 + 悬浮玻璃 Dock | Swiss 1px 模块化仪表盘（Linear / Raycast） |
| **核心优势** | 最耐看护眼、单屏扫读 5–6 篇、零毛玻璃满帧、实现最稳 | 视觉惊艳、最贴合“HTML 可视化内容”特征、叠卡空间直观 | **最突出「AI 对话绑定」核心卖点**（首屏直控 L3 通道 ON/OFF）、操作步数最短、零模糊 120fps |
| **主要短板** | 首屏无视觉预览；控制 L3 需切到「绑定」Tab | 需砍掉像素截图改 CSS 语义封面；海量列表浏览密度偏低 | 首屏 4 区块信息密度偏高，轻度用户初见偏“硬核工具” |
| **最适合用户** | 高频阅读、沉淀数百篇 HTML 资料 | 注重颜值、以交互页面/图表/视觉作品为主 | 重度 AI 玩家、高频多 AI 切换收集与开发者 |

> 三套方案风格、布局、导航拓扑、信息密度形成**真正且明显的区分度**，无换皮敷衍感。

### 4.2 推荐实现策略
1. **推荐优先方式（让用户选定 1 套默认主方案 + 三套并存热切换）**：
   - 因已严格统一 `AppController` 契约并抽取 `src/shared/`（`SandboxFrame`、`SourceDrawer`、`IntentSimulatorModal`、`BackupModal`、`AndroidGuideModal`），每套主题只需编写 **~4–5 个薄视图文件**（纯消费 `state` + `actions`），三套并存的总增量代码可控、零维护负担，且能让用户在手机上实时切换体验并挑选最顺手的一套。
   - **默认首屏皮肤推荐**：若追求**大众顺眼与零风险**，默认 **方案 A（素笺）**；若想在打开 App 第一秒就最大化凸显**「AI 对话自动绑定」差异化能力**，默认 **方案 C（方格 Bento）**；方案 B（流光，采用纯 CSS 语义封面版）作为高颜值视觉选项并存。
2. **若用户只想精做单套**：推荐 **方案 C（AI 效率拉满）或方案 A（阅读极致耐看）** 二选一，并吸收另一套的优点（例如方案 A 在首页顶部加一条极轻的「当前活跃 AI 绑定」折叠条，兼顾可读性与 1 步控绑）。

---

## 五、动工前执行清单（给实现阶段）

1. **先建 `src/core/types.ts` 与 `src/core/binding/aiRegistry.ts`**：一次性落定本报告第一节全部统一契约，作为所有前端与原生插件的唯一类型真源。
2. **优先落通核心单测（Vitest）**：覆盖编码检测（BOM / UTF-8 误标 GBK / 真 GB18030）、MHTML 提取、安全沙箱（断言无 `allow-same-origin` / `allow-top-navigation`）、中转穿透防误触 L3、纯 JS SHA-256 fallback。
3. **落盘 `src/shared/` 公共组件**（含唯一 `SandboxFrame` 与内置多 AI Intent 模拟器），再并行装配选定主题（或 A/B/C 三套并存）。
4. **收尾 Android 原生工程**：按修正后的 Manifest（去 `ACTION_SEND` `*/*`、补全 `<queries>`）与 3 个精简 Kotlin 类（无双份编码逻辑、带 `queueLock` 串行队列）接入并配置 GitHub Actions APK 构建。
