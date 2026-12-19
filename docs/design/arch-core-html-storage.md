# HTML Vault 核心数据架构、持久化存储与通用 HTML 兼容渲染方案

> 范围：仅设计阶段，不涉及业务代码改动。本文定义三套前端方案（Zen Paper / Spatial Glass / Bento Studio）100% 复用的核心层架构、接口契约、HTML 处理管线与双层存储一致性策略，原则是**精炼务实、拒绝过度设计、真实可用**。

---

## 1. 技术栈选型论证

### 1.1 最终选型（对齐现有工程 `package.json`）

- **前端核心与 UI**：React 19 + TypeScript 5.7（`strict: true`）+ Vite 6 + Tailwind CSS 4 + Lucide React
- **原生壳与桥接**：Capacitor 6（`@capacitor/core ^6.2.0`）+ 轻量原生 Android Kotlin 插件（`HtmlIntentBridgePlugin`）
- **单测环境**：Vitest 3 + jsdom（纯核心层可在 Node/jsdom 秒级验证，无需模拟器）

### 1.2 选型对比：Capacitor 6 混合架构 vs 纯原生（Kotlin + Jetpack Compose）

| 维度 | Capacitor 6 + React 19 + Kotlin 插件 | 纯原生（Kotlin + Compose） |
| --- | --- | --- |
| Android 深度集成 | ✅ Intent Filter（`ACTION_VIEW`/`ACTION_SEND`）、`ContentResolver` 流式落盘、`getReferrer()` 均由 Kotlin 实现，与纯原生无异 | ✅ 原生直调 |
| HTML 兼容与渲染 | ✅ 复用浏览器原生 `TextDecoder` / `DOMParser` / `iframe sandbox` / WebView，渲染引擎与解析代码零重复 | ⚠️ 仍需内嵌 WebView，且 JS↔Kotlin 双向状态、预览逻辑需双份维护 |
| 三套前端方案切换 | ✅ 共享单一 `AppController`，通过 `<ThemeShell>` 运行时秒切 A/B/C 三套 UI | ❌ 需写三套 Compose 页面，维护成本 3x |
| 本地即时预览与调试 | ✅ `vite --host` 手机浏览器秒开、PWA 安装、内置 AI Intent 模拟器 | ❌ 每次改动均需编译安装 APK |
| 离线搜索与备份 | ✅ IndexedDB + 原生文件双层协同，逻辑仅写一次 | ⚠️ 需绑定 Android Room/SQLite，无法在 Web 端复用 |
| 性能与包体 | 够用（核心文档管理为 IO 密集型；HTML 渲染本身就是 WebView） | 略优，但收益不抵开发与多端成本 |

**结论**：核心场景本质是「Android 系统级接收入口 + 高兼容 HTML 沙箱查看器 + 多套移动端 UI 体验」，Capacitor 6 + 极薄 Kotlin 插件把原生能力限制在最小边界（收 Intent、读权限 URI、存私有文件、查来源信息），业务与渲染逻辑 100% 沉淀在可测、可预览的 TypeScript 核心层。

### 1.3 推荐目录边界

```text
src/core/
  types.ts                 # 全局模型与 AppController 契约（零 UI 依赖）
  controller.ts            # createAppController() 状态机 + useAppController()
  html/
    detectEncoding.ts      # BOM / meta charset / UTF-8 严格解码 / GB18030 回退
    mhtmlParser.ts         # 轻量 RFC 2557 解析与 cid/Content-Location 内联
    normalizeHtml.ts       # 片段包装、viewport 注入、storage shim、外链检测
    extractMeta.ts         # title / previewText / searchText 抽取
    hash.ts                # Web Crypto SHA-256 + 非 HTTPS 纯 JS fallback
    sandbox.ts             # srcdoc / Blob URL / CSP 与消息白名单策略
  binding/                 # 由 @ai-binder 方案驱动（注册表、指纹、L1/L2/L3 匹配）
  storage/
    idbStore.ts            # 无依赖轻量 IndexedDB 封装
    nativeVaultAdapter.ts  # 对接 @android-native Kotlin 插件（Web 自动降级）
    reconcile.ts           # 启动双层对账与故障恢复
    search.ts              # 离线全文检索（权重打分 + 命中摘要）
    backup.ts              # JSON 导入导出（merge / replace）
src/themes/
  zen/  glass/  bento/     # 三套前端仅消费 AppController，严禁直连 IDB / Capacitor
```

---

## 2. 核心数据模型与统一接口契约

所有模型与契约放入 `src/core/types.ts`。设计原则：**列表元数据与大体积正文物理分离**，避免首页渲染时反序列化数 MB HTML 字符串；派生统计（如分类文档数、绑定命中列表）由 selector 计算，避免冗余字段失步。

### 2.1 数据模型

```ts
export type ThemeScheme = 'zen' | 'glass' | 'bento';
export type DarkMode = 'system' | 'light' | 'dark';
export type RuntimeKind = 'web' | 'pwa' | 'android';

export type HtmlSourceKind =
  | 'file'
  | 'mhtml'
  | 'fragment'
  | 'share-text'
  | 'paste'
  | 'url';

export type MatchLevel = 'L1' | 'L2' | 'L3';
export type SyncState = 'synced' | 'pending-native' | 'pending-idb' | 'native-only';

/** 轻量索引记录（常驻 IndexedDB `documents` store 与内存列表） */
export interface HtmlDocument {
  id: string;
  categoryId: string;
  bindingId?: string;
  /** 同对话/同名文档分组 ID，用于版本折叠 */
  versionGroupId: string;
  version: number;           // 从 1 递增
  isLatest: boolean;

  title: string;
  fileName: string;
  mimeType: string;
  detectedEncoding: string;  // e.g. 'utf-8' | 'gb18030' | 'utf-16le'
  sizeBytes: number;
  contentHash: string;       // 原始字节 SHA-256 hex，用于精确去重
  sourceKind: HtmlSourceKind;
  previewText: string;       // 纯文本摘要 <= 240 字
  thumbnailDataUrl?: string; // 可选：前端懒生成的轻量预览图

  // 来源与 AI 对话上下文
  sourceAppId: string;       // e.g. 'deepseek' | 'chatgpt' | 'wechat' | 'unknown'
  sourceAppName?: string;
  sourceReferrer?: string;
  sourceUri?: string;
  conversationKey?: string;
  conversationTitle?: string;
  autoClassified: boolean;
  matchedRuleLevel: MatchLevel | null;

  starred: boolean;
  tags: string[];

  // 存储指针与一致性状态
  nativePath?: string;       // 相对 filesDir/html_vault/，如 docs/<id>/raw.html
  syncState: SyncState;
  hasExternalResources: boolean;

  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
}

/** 正文与检索文本分离存储（IndexedDB `contents` store，按需加载） */
export interface HtmlContentRecord {
  docId: string;
  /** 标准化前的解码文本（仅在 Web/PWA 或开启双写缓存时存在） */
  rawHtml?: string;
  /** 剔除 script/style/dataURL 后的规范化小写纯文本，截断上限 100KB */
  searchText: string;
  byteSize: number;
  updatedAt: number;
}

export interface Category {
  id: string;
  name: string;
  icon: string;              // lucide 图标名或 emoji 标识
  color: string;             // hex 色值
  sortOrder: number;
  isSystem?: boolean;        // 如默认「收件箱 / 未分类」不可删除
  createdAt: number;
  updatedAt: number;
}

/** 与 @ai-binder 三级匹配链严格对齐 */
export interface AiConversationBinding {
  id: string;
  appId: string;
  categoryId: string;
  label: string;             // 用户可读名称（如「React 学习对话」）
  level: MatchLevel;         // L1 精确对话指纹 | L2 标题/文件名关键词 | L3 活跃置顶会话
  conversationKey?: string;  // L1
  urlPattern?: string;       // L1
  keywords?: string[];       // L2
  filenamePattern?: string;  // L2
  isActiveSession?: boolean; // L3：同一 appId 同时仅允许一条 enabled 置顶
  enabled: boolean;
  hitCount: number;
  lastHitAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** 与 @android-native 插件及 PWA/Web 入口共享的原始输入结构 */
export interface IncomingHtmlPayload {
  id: string;
  action:
    | 'VIEW'
    | 'SEND'
    | 'SEND_MULTIPLE'
    | 'FILE_HANDLER'
    | 'SHARE_TARGET'
    | 'PICKER'
    | 'PASTE'
    | 'SIMULATOR';
  /** Android 原生层优先落盘，只传相对路径，避免 Bridge JSON 传输大文件 OOM */
  nativeTempPath?: string;
  rawBytes?: Uint8Array;
  rawText?: string;

  mimeType?: string;
  fileName?: string;
  sizeBytes?: number;

  referrer?: string;
  uri?: string;
  uriAuthority?: string;
  extraTitle?: string;
  extraSubject?: string;
  extraText?: string;
  extraUrl?: string;
  clipText?: string;

  receivedAt: number;
}
```

### 2.2 `AppController` 统一接口契约

三套前端方案只通过 `state` + `actions` 驱动交互；所有持久化、管线解析、绑定匹配、Undo 计时均封装在控制器内部。

```ts
export interface DocumentFilters {
  categoryId?: string | null;
  sourceAppId?: string | null;
  starredOnly?: boolean;
  includeOldVersions?: boolean;
  query: string;
  sortBy: 'updatedAt' | 'createdAt' | 'lastOpenedAt' | 'title';
}

export interface AutoSaveEvent {
  eventId: string;
  docId: string;
  title: string;
  categoryId: string;
  previousCategoryId?: string;
  bindingId?: string;
  level: MatchLevel;
  isDuplicate: boolean;
  versionCreated: number;
  expiresAt: number;         // 默认 +4000ms，用于胶囊/轻提示撤销或改类
}

export interface PendingIncomingView {
  payload: IncomingHtmlPayload;
  suggestedTitle: string;
  sourceAppId: string;
  sourceAppName: string;
  conversationKey?: string;
  conversationTitle?: string;
  duplicateOfDocId?: string;
  previewText: string;
  detectedEncoding: string;
  sourceKind: HtmlSourceKind;
  warnings: string[];
}

export interface RenderedDocument {
  doc: HtmlDocument;
  rawHtml: string;
  normalizedHtml: string;    // 运行时即时构建并做内存 LRU 缓存
  warnings: string[];
  hasExternalResources: boolean;
  renderMode: 'srcdoc' | 'blob' | 'too-large';
}

export interface StorageStats {
  docCount: number;
  totalBytes: number;
  unsyncedCount: number;
  lastReconcileAt?: number;
  persistedGranted?: boolean;
}

export interface AppState {
  ready: boolean;
  runtime: RuntimeKind;
  themeScheme: ThemeScheme;
  darkMode: DarkMode;
  strictOfflineRender: boolean; // 全局默认 CSP 开关：严格离线 / 允许在线外链
  duplicatePolicy: 'version' | 'overwrite' | 'separate';

  documents: HtmlDocument[];
  categories: Category[];
  bindings: AiConversationBinding[];
  filters: DocumentFilters;

  pendingIncoming: PendingIncomingView | null;
  activeDocId: string | null;
  lastAutoSaveEvent: AutoSaveEvent | null;
  storageStats: StorageStats;
  lastError: string | null;
}

export interface CommitIncomingDecision {
  categoryId: string;
  title?: string;
  tags?: string[];
  /** 若用户在首次保存弹窗勾选「绑定此对话」 */
  bindConversation?: {
    level: MatchLevel;
    label: string;
    keywords?: string[];
    conversationKey?: string;
  };
  duplicateAction?: 'open-existing' | 'move-category' | 'save-as-new';
}

export interface SearchHit {
  doc: HtmlDocument;
  score: number;
  snippet?: string;
}

export interface AppController {
  getState(): AppState;
  subscribe(listener: () => void): () => void;

  // 1) 接收与归类管线
  ingestIncoming(payload: IncomingHtmlPayload): Promise<'auto-saved' | 'needs-choice' | 'duplicate' | 'rejected'>;
  commitIncoming(decision: CommitIncomingDecision): Promise<HtmlDocument>;
  dismissIncoming(): Promise<void>;
  undoLastAutoSave(eventId: string): Promise<void>;
  reassignDocumentCategory(
    docId: string,
    categoryId: string,
    createBinding?: { level: MatchLevel; label: string }
  ): Promise<void>;
  importFiles(files: FileList | File[]): Promise<{ saved: number; duplicates: number; rejected: number }>;

  // 2) 文档读写与版本
  openDocument(id: string): Promise<void>;
  closeDocument(): void;
  loadDocumentContent(id: string, opts?: { viewport?: 'mobile' | 'desktop'; strictOffline?: boolean }): Promise<RenderedDocument>;
  updateDocument(id: string, patch: Partial<Pick<HtmlDocument, 'title' | 'categoryId' | 'tags' | 'starred'>>): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  deleteDocuments(ids: string[]): Promise<void>;
  toggleStar(id: string): Promise<void>;
  getVersions(versionGroupId: string): HtmlDocument[];
  searchDocuments(query: string, filters?: Partial<DocumentFilters>): Promise<SearchHit[]>;
  setFilters(patch: Partial<DocumentFilters>): void;

  // 3) 分类与 AI 绑定
  createCategory(input: Pick<Category, 'name' | 'icon' | 'color'>): Promise<Category>;
  updateCategory(id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color'>>): Promise<void>;
  deleteCategory(id: string, fallbackCategoryId: string): Promise<void>;
  reorderCategories(orderedIds: string[]): Promise<void>;

  createBinding(input: Omit<AiConversationBinding, 'id' | 'hitCount' | 'createdAt' | 'updatedAt'>): Promise<AiConversationBinding>;
  updateBinding(id: string, patch: Partial<Omit<AiConversationBinding, 'id' | 'createdAt'>>): Promise<void>;
  deleteBinding(id: string): Promise<void>;
  setActiveSessionBinding(appId: string, categoryId: string, label?: string): Promise<AiConversationBinding>;
  clearActiveSessionBinding(appId: string): Promise<void>;

  // 4) 偏好、导出、备份与自检
  setThemeScheme(scheme: ThemeScheme): void;
  setDarkMode(mode: DarkMode): void;
  setStrictOfflineRender(enabled: boolean): void;
  setDuplicatePolicy(policy: 'version' | 'overwrite' | 'separate'): void;
  exportDocumentFile(id: string, format: 'raw' | 'normalized'): Promise<void>;
  exportBackupJson(opts: { includeContent: boolean }): Promise<Blob>;
  importBackupJson(file: File, mode: 'merge' | 'replace'): Promise<{ categories: number; bindings: number; documents: number }>;
  repairStorageConsistency(): Promise<StorageStats>;
}
```

> 说明：三套 UI 通过 `useAppController()` 获取 `{ state, controller }` 即可，内部配合 `useSyncExternalStore` 保证 React 19 并发渲染安全，无需引入 Redux/Zustand 等额外依赖。

---

## 3. 通用 HTML 全兼容处理管线

管线固定为 6 个纯函数阶段（无 DOM 全局副作用，便于 Vitest 单测）：

```text
rawBytes / rawText
  -> [1.嗅探校验] -> [2.编码检测解码] -> [3.MHTML提取]
  -> [4.标准化包装 & 元信息抽取] -> [5.哈希去重 & 绑定匹配] -> [6.沙箱渲染]
```

### 3.1 阶段 1：格式嗅探（防 `*/*` 误触非 HTML）

1. 检查扩展名（`.html/.htm/.xhtml/.mhtml/.mht`）与 MIME（`text/html`、`application/xhtml+xml`、`multipart/related`、`message/rfc822`）。
2. 检查前 4KB 字节：排除含大量 `0x00` 的二进制文件（PDF/ZIP/PNG 等直接返回 `rejected` 并给出友好提示）。
3. 识别 MHTML：`MIME-Version:` 且含 `boundary=` / `Content-Type: multipart/related`。
4. 识别 HTML 完整文档或片段：匹配 `<!doctype html`、`<html`、`<head`、`<body` 或常见语义/交互标签（`<div|<section|<article|<table|<svg|<canvas|<script|<style|<p|<h[1-6]`）。
5. 来自 `ACTION_SEND` 的纯文本分享（非 HTML）：默认弹窗确认「包装为可排版 HTML 笔记保存」还是忽略；不静默吞掉非 HTML 垃圾文本。

### 3.2 阶段 2：编码自动检测（零外部大库）

按以下严格优先级解码 `Uint8Array`，并记录 `detectedEncoding`：

1. **BOM 优先**：
   - `EF BB BF` → `utf-8`
   - `FF FE` → `utf-16le`
   - `FE FF` → `utf-16be`
2. **`<meta>` 声明嗅探**（仅扫描前 4KB ASCII 文本）：
   - 匹配 `<meta charset="...">` 与 `<meta http-equiv="content-type" content="...charset=...">`。
   - 别名归一化：`gb2312` / `gb_2312` / `gbk` / `x-gbk` 统一映射为 **`gb18030`**（`TextDecoder('gb18030')` 原生向下兼容 GBK 与 GB2312，覆盖所有常见中文历史 HTML）；`utf8` → `utf-8`；`big5` → `big5`。
3. **严格 UTF-8 试解码**：`new TextDecoder('utf-8', { fatal: true }).decode(bytes)`；成功即采用 `utf-8`（防止缺失 meta 的现代文件被误判）。
4. **中文兜底**：UTF-8 失败时回退 `new TextDecoder('gb18030', { fatal: false })`；若替换字符 `\uFFFD` 占比异常高且字节特征偏单字节西欧文本，再回退 `windows-1252`。

> **关键防乱码规则**：生成 `normalizedHtml` 时，把原有的 `<meta charset="gbk">` / `http-equiv="Content-Type"` 改写为 `UTF-8`，防止 iframe 二次按旧编码解释 UTF-8 字符串造成乱码；原生 `raw.<ext>` 文件始终保存原始字节。

### 3.3 阶段 3：MHTML / MHT 轻量提取（RFC 2557）

- 按顶层 `boundary` 切分 MIME parts，解析每个 part 的 `Content-Type`（含子 `charset`）、`Content-Transfer-Encoding`、`Content-Location`、`Content-ID`。
- 解码规则：
  - `quoted-printable`：先移除软换行 `=\r?\n`，再将 `=XX` 还原为**原始字节数组**，最后按该 part 的 charset 调 `TextDecoder`（绝不能按字符直接替换，否则中文多字节会乱码！）。
  - `base64`：去空白后转字节流，文本类按 charset 解码，二进制资源转 `data:<mime>;base64,...`。
- 主文档选取：首个 `text/html` part。
- 资源内联：将 HTML 中 `cid:<id>` 及相对/绝对匹配 `Content-Location` 的 `src`/`href`/`url(...)` 替换为 `data:` URL。
- **内存护栏**：单资源上限 **4 MB**，整篇内联总膨胀上限 **25 MB**；超限资源保持占位并向 `warnings` 追加提示，防止超大网页 MHTML 卡死 WebView。

### 3.4 阶段 4：残缺 HTML 片段自动包装与单文件特性兼容

**绝不剥离 `<style>`、`<script>`、`<svg>`、`<canvas>` 或 `data:` URL**——本应用是全保真 HTML 查看器，安全性由沙箱边界而非破坏性 HTML 清洗保证。

- **残缺片段判断**：不含 `<!doctype` 或 `<html` 时，自动补齐最小外壳：
  ```html
  <!doctype html>
  <html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="color-scheme" content="light dark" />
    <style data-hv-base>
      *, *::before, *::after { box-sizing: border-box; }
      body { margin: 0; padding: 16px; line-height: 1.65; word-break: break-word;
             font-family: system-ui, -apple-system, "PingFang SC", sans-serif; }
      img, svg, canvas, video { max-width: 100%; height: auto; }
      pre { overflow-x: auto; }
      table { max-width: 100%; display: block; overflow-x: auto; }
    </style>
  </head>
  <body><!-- 原始片段 --></body>
  </html>
  ```
- **完整文档视口控制**：
  - 缺少 `<meta name="viewport">` 时在 `<head>` 注入移动端适配标签。
  - 查看器支持一键切换 `mobile`（移动端自适应） / `desktop`（强制 `width=1280` 模拟桌面原宽，便于看 ECharts/宽表格）。
- **单文件内联特性兼容（CSS / JS / Canvas / SVG / KaTeX / ECharts）**：
  - **Opaque origin Storage Shim**（重要）：由于安全沙箱禁用了 `allow-same-origin`，页面内访问 `localStorage` / `sessionStorage` 会直接抛 `SecurityError`，导致许多 AI 生成的交互式单文件 App 白屏。因此在 `normalizedHtml` 顶部注入 ~20 行轻量 try/catch 内存 Shim（仅在原生访问抛错时接管），保留页面内交互与当前阅读会话的局部状态。
  - **外链资源探测与离线提示**：正则扫描 `<script src="http...">`、`<link rel="stylesheet" href="http...">`、`<img src="http...">`，标记 `hasExternalResources`；注入只读 `error` 监听器，当离线导致 CDN 版 KaTeX/ECharts 加载失败时通过 `postMessage` 通知查看器顶部轻提示。**默认不主动代抓或缓存外链脚本**，兼顾安全与简洁。
  - **摘要提取防卡顿**：`extractMeta` 在送入 `DOMParser`（或正则提取）前先剔除 `<script>`、`<style>`、`<noscript>` 内容以及 `data:...;base64,...` 长串，防止大体积单文件阻塞主线程。

### 3.5 阶段 5：安全沙箱渲染方案

> **安全红线：绝对禁止在 `<iframe sandbox>` 中同时开启 `allow-scripts` 与 `allow-same-origin`！** 一旦同时开启，HTML 内恶意脚本即可移除自身 `sandbox` 属性，直接访问宿主 App 的 `IndexedDB`、`localStorage` 与 `window.Capacitor`，窃取全部文档与 AI 绑定记录。

| 文件体积 / 场景 | 渲染通道 | 隔离机制 | 说明 |
| --- | --- | --- | --- |
| ≤ 2 MB（95% 场景） | `iframe srcdoc` | `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"`（**无 `allow-same-origin`**） | 产生 opaque origin（`null`），与宿主完全隔离；Web/PWA/Android 行为一致 |
| 2 MB ~ 10 MB | `Blob URL`（`iframe src`） | 同上 `sandbox` 属性（**仍无 `allow-same-origin`**，防止部分 WebView 下 `blob:` 继承宿主 origin） | 避免大字符串反复序列化进 `srcdoc` 属性；卸载时 `URL.revokeObjectURL` |
| > 10 MB | 默认拦截并提示（可选强制 Blob 渲染 / 系统浏览器外开） | 通过 Android `FileProvider` 只读临时 URI 交给系统浏览器 | 避免移动端 WebView OOM 闪退 |

- **双档 CSP 策略（注入 `<head>` 首位 `<meta http-equiv="Content-Security-Policy">`）**：
  - **兼容模式（默认）**：允许内联脚本/样式/`data:`/`blob:` 及外部 HTTPS 静态资源（保障依赖 CDN 的 KaTeX/ECharts/WebFonts 在线正常渲染），禁止 `object-src`、`base-uri` 劫持与 `frame-ancestors`。
  - **严格离线模式（用户可全局或单篇切换）**：`default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none';`，彻底阻止恶意 HTML 联网外传数据。
- **受控 `postMessage` 桥**：宿主监听器严格校验 `event.source === iframe.contentWindow`，仅接受只读白名单事件：`hv:height`、`hv:title`、`hv:ext-resource-error`、`hv:link-click`（外部 `http(s)` 链接提示用户后交系统浏览器打开，不直接在 iframe 内跳钓鱼页）。不暴露任何写入、查询存储或调用插件的接口。

### 3.6 阶段 6：去重哈希、版本策略、离线全文搜索与 JSON 备份

#### A. 去重哈希（兼容非 HTTPS 局域网调试）
- 基于原始字节计算 **SHA-256** hex：优先 `crypto.subtle.digest('SHA-256', bytes)`。
- **真实踩坑兜底**：手机局域网预览 `http://192.168.x.x:5173` 属于非安全上下文，`crypto.subtle` 为 `undefined`。必须在 `src/core/html/hash.ts` 内置约 60 行无依赖纯 JS SHA-256 回退，保证开发环境与生产哈希结果完全一致。

#### B. 同名 / 同对话更新版本策略（拒绝复杂版本树）
1. **精确重复**（`contentHash` 完全一致）：不重复写入正文；更新 `lastOpenedAt`，若用户在弹窗中显式换了分类，则提供「定位已存在 / 移动分类 / 强制新建」。
2. **版本演进**（内容不同且命中同一 `versionGroupId`）：
   - `versionGroupId` 生成规则：有 `conversationKey` 时用 `sha256(appId + '|' + conversationKey + '|' + normalizedFileName)`，否则用 `sha256(categoryId + '|' + normalizedFileName)`。
   - 按 `duplicatePolicy` 处理（默认 `'version'`）：新增记录 `version = max + 1`、`isLatest = true`，旧版置 `isLatest = false`；列表默认仅显示最新版并附 `vN` 角标，点击可回溯历史版本。
   - 可选 `'overwrite'`（原地更新正文与哈希）或 `'separate'`（独立新文档）。
3. **全新文档**：生成新 `id` 与 `versionGroupId`，`version = 1, isLatest = true`。

#### C. 离线全文搜索（零分词库、中英文秒搜）
- 字段权重：`title` ×4、`fileName` ×3、`categoryName / sourceAppName / tags / conversationTitle` ×2、`searchText` ×1。
- 匹配策略：查询词小写化后按空白切分（多词 AND）；采用子串匹配（`includes`），对中文无需携带数 MB 分词词典且命中准确。
- 性能预算：≤ 2000 篇时先匹配常驻内存的元数据，再按需扫 `contents.searchText`（单篇截断 ≤100KB），总耗时 < 20ms；输出 ±24 字命中摘要供高亮。超过 2000 篇再按需演进至 Web Worker + 2-gram 倒排，MVP 不预建。

#### D. JSON 导入导出备份
```json
{
  "format": "html-vault-backup",
  "schemaVersion": 1,
  "exportedAt": 1734614400000,
  "includeContent": true,
  "categories": [],
  "bindings": [],
  "documents": [],
  "contents": [{ "docId": "...", "rawHtml": "...", "detectedEncoding": "utf-8" }]
}
```
- **精简原则**：备份不导出 `previewText`、`searchText`、`normalizedHtml` 等派生字段，导入时经管线幂等重建，显著缩小备份体积。
- **两种模式**：`includeContent: false`（仅规则与元数据快照） / `includeContent: true`（完整备份）。
- **导入策略**：先完整校验 `format`、`schemaVersion` 与必填字段再动库，支持 `merge`（按 `id`/`contentHash` 合并）与 `replace`（事务覆盖），防损坏备份文件清空现有数据。
- **落盘出口**：Android 走原生分享/SAF 导出；Web/PWA 走 Blob 下载。

---

## 4. 双层存储架构与一致性策略

### 4.1 IndexedDB 结构（Web/PWA 与 Android WebView 共用）

DB 名：`html_vault_db`（`version = 1`），无依赖轻量 Promise 封装，5 个 object store：

| Store | `keyPath` | 索引 | 存储内容 |
| --- | --- | --- | --- |
| `meta` | `key` | — | `themeScheme`, `darkMode`, `strictOfflineRender`, `duplicatePolicy`, `lastReconcileAt` |
| `categories` | `id` | `sortOrder` | `Category` |
| `bindings` | `id` | `appId`, `categoryId`, `level` | `AiConversationBinding` |
| `documents` | `id` | `categoryId`, `contentHash`, `versionGroupId`, `sourceAppId`, `createdAt`, `updatedAt`, `isLatest` | `HtmlDocument`（仅轻量元数据与 ≤240 字摘要） |
| `contents` | `docId` | — | `HtmlContentRecord`（`searchText` 必存；`rawHtml` 在 Web/PWA 必存，Android 可按策略只做最近 N 篇 LRU 缓存以省空间） |

> **关键设计取舍**：**不持久化 `normalizedHtml`**。仅存原始 HTML（或原生 `raw.<ext>`）+ `searchText`，渲染时按需生成 `normalizedHtml` 并做内存 LRU 缓存。这样既省去一倍存储占用，日后升级 viewport / storage shim / CSP 规则也**完全不需要数据迁移**。

### 4.2 Android 私有目录结构（原生单点真源）

```text
filesDir/html_vault/
  inbox/<incomingId>.bin        # Kotlin 收到 Intent 后立即流式拷贝落盘（防临时 URI 权限失效）
  inbox/<incomingId>.meta.json  # 来源、MIME、DISPLAY_NAME、referrer 等元数据
  docs/<docId>/raw.<ext>        # 永久保存的原始字节真源（独立于 WebView 数据）
  meta/manifest.json            # 轻量原子索引快照（防用户清空 WebView 缓存后丢失分类与绑定）
```

### 4.3 双层一致性与故障恢复（拒绝复杂分布式事务）

1. **写入流程（以 Android Intent 接入为例）**：
   - Kotlin 收到 Intent 第一时间用 `ContentResolver` 流式写 `inbox/<id>.tmp` → `renameTo` 原子转为 `inbox/<id>.bin` + `.meta.json`。
   - JS 层拉取队列元数据 → 调用插件读取字节（分块或按路径读取，避免超大文件经 JSON 桥卡死）→ 走第 3 节管线生成 `contentHash`、`previewText`、`searchText`、匹配绑定。
   - 提交保存：Kotlin 将 `inbox/<id>.bin` 原子移入 `docs/<docId>/raw.<ext>` → 写 IndexedDB（`documents` + `contents`）→ 防抖 500ms 原子重写 `meta/manifest.json`（`.tmp` → `renameTo`）→ 标记 `syncState = 'synced'`。
   - 若原生落盘成功但 IDB 写入失败，启动对账会自动补索引；若 Web/PWA 环境则仅写 IndexedDB 并申请 `navigator.storage.persist()` 降低被系统回收概率。
2. **读取回退**：
   - 列表、筛选、绑定匹配 100% 走 IndexedDB（零原生跨桥延迟）。
   - 打开正文时优先读 `contents.rawHtml`；若缺失（Android `native-only` 或被 LRU 驱逐），通过 Kotlin 插件读取 `docs/<docId>/raw.<ext>` 并按 `detectedEncoding` 解码。
3. **启动轻量对账（`reconcile()`，异步执行不阻塞首屏）**：
   - 扫描 `inbox/` 中未消费项 → 补推至 `pendingIncoming`。
   - 对比 `docs/` 与 IndexedDB `documents`：存在孤立原生文件（典型场景：WebView 缓存被系统/用户清除）→ 读取 `meta/manifest.json`（缺失时重新嗅探文件本身）自动重建 `categories`/`bindings`/`documents` 索引，真正实现**永久保存不丢失**。
   - IndexedDB 存在 `pending-native` 且仍有 `rawHtml` → 后台补写原生文件后置 `synced`。
4. **删除顺序**：先删 IndexedDB 记录并更新 `manifest.json`，再删 `docs/<docId>/` 目录。宁可短暂遗留孤立文件（可被清理工具回收），绝不保留指向已删文件的坏索引。
5. **非目标（明确克制）**：MVP 不引入 SQLite/WASM FTS5（增加编译成本且破坏与 Web 端共享模型）、不做多端云同步/CRDT、不强行在所有操作中上 Web Worker（仅保留管线纯函数边界，>500KB 解析或 >2000 篇检索时可无痛移入 Worker）。

---

## 5. 关键风险与缓解清单

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| `sandbox` 误加 `allow-same-origin` | 恶意 HTML 窃取全部文档与绑定 | 代码评审红线 + 单测断言生成的 iframe 属性绝不含 `allow-same-origin` |
| 非 HTTPS 局域网无 `crypto.subtle` | 预览环境哈希去重报错 | `hash.ts` 内置纯 JS SHA-256 fallback |
| GBK/GB2312 中文文件乱码或二次解码错乱 | 历史网页不可读 | BOM → meta（统一映射 `gb18030`）→ 严格 UTF-8 → `gb18030`；`normalizedHtml` 改写 charset 为 `utf-8` |
| opaque origin 下 `localStorage` 抛 `SecurityError` | AI 生成的交互 HTML 白屏 | `normalizedHtml` 注入轻量 try/catch 内存 Shim |
| `*/*` Intent 误触非 HTML 文件 | 垃圾数据污染库 | 字节嗅探排除二进制，非 HTML 友好提示并拒绝静默入库 |
| 大文件走 `srcdoc` / Bridge JSON | WebView OOM / 卡死 | 原生只传路径；≤2MB `srcdoc`、2–10MB `Blob URL`、>10MB 提示并支持外部打开 |
| WebView 数据被系统/用户清理 | 索引与绑定规则丢失 | Android `filesDir/html_vault/docs/` + 原子 `manifest.json` 双写，启动自动重建索引 |
