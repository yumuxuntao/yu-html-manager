# 各大 AI 应用对话绑定与自动归类引擎设计

> 状态：设计稿（仅设计阶段，不含业务代码）  
> 负责人：`@ai-binder`  
> 适用范围：「HTML Vault 随身 HTML 管理器」Android（Capacitor + Kotlin）与 Web/PWA 预览环境  
> 核心目标：把 AI App 某对话绑定到分类后，**下次从该对话保存 HTML 零选类、静默落盘、4 秒可撤销**。

---

## 0. Android 沙箱现实边界（诚实前提）

在未 Root、不滥用无障碍服务的前提下，第三方 AI App 不会把私有数据库或当前会话 ID 主动暴露给外部应用。本方案**100% 基于 Android 标准公开信号 + 用户可控的置顶会话通道**实现：

| 信号类别 | Android 沙箱可否获取 | 可靠度 | 备注 |
| --- | :---: | --- | --- |
| 第三方 App 私有聊天 DB / 内存会话 ID | ❌ 不可 | — | 严禁绕过沙箱或依赖无障碍读屏 |
| `Activity.getReferrer()` / `EXTRA_REFERRER` | ⚠️ 部分可 | 高 | 部分国产 ROM / 微信转发可能抹去或变为系统选择器 |
| `content://` URI `authority` & `path` | ✅ 可 | 高 | `FileProvider` authority 经常稳定标识来源 App |
| `OpenableColumns.DISPLAY_NAME` | ✅ 可 | 中 | 部分 App 会改写为 `export.html` 或随机名 |
| `EXTRA_TITLE` / `EXTRA_SUBJECT` / `EXTRA_TEXT` | ✅ 可 | 中-高 | 分享链接常带对话 URL/UUID |
| HTML 内部 `<meta>` / `<title>` / `canonical` / 注释 / 水印 | ✅ 可 | 中-高 | 对中转转发（如微信转存）尤为关键 |
| 剪贴板链接 | ⚠️ 仅显式触发 | 中 | Android 10+ 限制后台读取，12+ 弹提示；**默认关闭，仅手动按钮/开关触发** |
| 用户手动置顶的「活跃绑定会话（L3）」 | ✅ 100% 可控 | 确定 | 彻底兜底「导出 HTML 不带对话 ID」的国产 AI App |

**设计底线**：零云端上传、零无障碍权限、零正则回溯风险、零过度抽象（纯 TypeScript 确定性函数，无 ML/NLP 依赖）。

---

## 1. 主流 AI 应用及常见来源 App 注册表

### 1.1 字段定义（`SourceAppRegistryEntry`）

```ts
export type SourceAppKind = 'ai' | 'relay' | 'browser' | 'file_manager' | 'custom';

export interface SourceAppRegistryEntry {
  appId: string;                     // 稳定内部 ID，如 'deepseek'
  displayName: string;               // 展示名，如 'DeepSeek'
  shortName: string;                 // 徽标简称，如 'DS'
  kind: SourceAppKind;
  packageNames: string[];            // 官方 Android 包名
  authorityPatterns: string[];       // 精确值或前缀正则（标注 verified / heuristic）
  authorityConfidence: 'verified' | 'heuristic';
  urlPatterns: Array<{
    regex: string;                   // 命名捕获组 (?<id>...) 优先
    scope: 'conversation' | 'share' | 'app';
    namespace: string;               // 写入 conversationKey 的命名空间，如 'c' | 's' | 'chat'
  }>;
  htmlHints?: string[];              // HTML 内域名/watermark/meta 关键字（小写子串匹配）
  titleSuffixes?: string[];          // 清洗 <title> 用的尾部噪声
  iconKey: string;                   // Lucide / 内置 SVG 徽标键
  brandColor: string;                // 主主题色（HEX）
  accentBg: string;                  // 浅色微底色（HEX，UI 三套方案可按需覆盖）
  supportsL3Default: boolean;        // 首次绑定时是否允许默认勾选 L3 活跃会话
  typicalIdQuality: 'high' | 'medium' | 'low'; // 常见导出是否带会话 ID
}
```

### 1.2 内置注册表（11 款主流 AI App + 常见中转/来源 App）

> **标注说明**：所有 Android 包名均已核实为官方发布包名；`FileProvider` authority 仅将公开文档/社区广泛验证的条目（如微信、QQ、Chrome、夸克）标为 `verified`，AI App 因版本/渠道差异可能调整内部 authority，统一标为 `heuristic`（匹配规则：精确匹配 → `^<pkg>(\..+)?(fileprovider|file_provider|provider)$` 不区分大小写前缀匹配）。

| `appId` | 名称 | 官方包名 (`packageNames`) | `FileProvider` authority 特征 | 分享/对话 URL 正则（匹配 `conversationKey`） | 图标 / 主题色 | L3 默认 / ID 质量 |
| --- | --- | --- | --- | --- | --- | :---: |
| `deepseek` | DeepSeek | `com.deepseek.chat` | `^com\.deepseek\.chat(\..+)?fileprovider$` *(heuristic)* | `chat\.deepseek\.com/a/chat/s/(?<id>[a-f0-9-]{16,})` *(私有会话，无官方公开快照分享链接)* | `sparkles` / `#4D6BFE` | ✅ / `low` |
| `chatgpt` | ChatGPT | `com.openai.chatgpt` | `^com\.openai\.chatgpt(\..+)?fileprovider$` *(heuristic)* | `(chatgpt\.com\|chat\.openai\.com)/(?<ns>c\|share)/(?<id>[a-zA-Z0-9-]{16,})` | `message-circle` / `#10A37F` | ✅ / `high` |
| `claude` | Claude | `com.anthropic.claude` | `^com\.anthropic\.claude(\..+)?fileprovider$` *(heuristic)* | `claude\.ai/(?<ns>chat\|share)/(?<id>[a-zA-Z0-9-]{16,})` | `asterisk` / `#D97757` | ✅ / `high` |
| `gemini` | Gemini | `com.google.android.apps.bard` | `^com\.google\.android\.apps\.bard(\..+)?fileprovider$` *(heuristic)* | `gemini\.google\.com/app/(?<id>[a-zA-Z0-9_-]{10,})`；`g\.co/gemini/share/(?<id>[a-zA-Z0-9_-]{8,})` | `gem` / `#4285F4` | ✅ / `medium` |
| `doubao` | 豆包 | `com.larus.nova` | `^com\.larus\.nova(\..+)?(fileprovider\|provider)$` *(heuristic)* | `(www\.)?doubao\.com/chat/(?<id>\d{6,}\|[a-zA-Z0-9_-]{12,})` | `orbit` / `#3370FF` | ✅ / `low` |
| `kimi` | Kimi | `com.moonshot.kimichat` | `^com\.moonshot\.kimichat(\..+)?(fileprovider\|provider)$` *(heuristic)* | `kimi\.(moonshot\.cn\|com\|ai)/chat/(?<id>[a-zA-Z0-9_-]{12,})` | `moon` / `#1C1F23` | ✅ / `medium` |
| `tongyi` | 通义千问 | `com.aliyun.tongyi` | `^com\.aliyun\.tongyi(\..+)?(fileprovider\|provider)$` *(heuristic)* | `tongyi\.aliyun\.com/qianwen/\?(?:.*&)?sessionId=(?<id>[a-zA-Z0-9_-]{8,})`；`chat\.qwen\.ai/c/(?<id>[a-zA-Z0-9_-]{12,})` | `cpu` / `#615CED` | ✅ / `medium` |
| `yuanbao` | 腾讯元宝 | `com.tencent.hunyuan.app.chat` | `^com\.tencent\.hunyuan\.app\.chat(\..+)?(fileprovider\|provider)$` *(heuristic)* | `yuanbao\.tencent\.com/(?:bot/app/share/)?chat/(?<id>[a-zA-Z0-9_-]{10,})` | `coins` / `#07C160` | ✅ / `low` |
| `wenxiaoyan` | 文小言 / 文心一言 | `com.baidu.newapp` | `^com\.baidu\.newapp(\..+)?(fileprovider\|provider)$` *(heuristic)* | `(yiyan\|wenxin)\.baidu\.com/share/(?<id>[a-zA-Z0-9_-]{8,})` | `compass` / `#2932E1` | ✅ / `low` |
| `poe` | Poe | `com.poe.android` | `^com\.poe\.android(\..+)?fileprovider$` *(heuristic)* | `poe\.com/(?<ns>chat\|s)/(?<id>[a-zA-Z0-9_-]{8,})` | `zap` / `#5F4B8B` | ✅ / `medium` |
| `perplexity` | Perplexity | `ai.perplexity.app.android` | `^ai\.perplexity\.app\.android(\..+)?fileprovider$` *(heuristic)* | `perplexity\.ai/search/(?<id>[a-zA-Z0-9._-]{8,})` | `search` / `#20808D` | ✅ / `medium` |
| `wechat` | 微信 | `com.tencent.mm` | `com.tencent.mm.external.fileprovider` *(verified)* | —（仅中转来源，触发 HTML 穿透） | `message-square` / `#07C160` | ❌ / `low` |
| `qq` | QQ | `com.tencent.mobileqq` | `com.tencent.mobileqq.fileprovider` *(verified)* | —（仅中转来源，触发 HTML 穿透） | `messages-square` / `#12B7F5` | ❌ / `low` |
| `browser` | 浏览器 | `com.android.chrome`, `com.microsoft.emmx`, `com.quark.browser`, `mark.via`, `org.mozilla.firefox`, `com.UCMobile`, `com.sec.android.app.sbrowser` | `com.android.chrome.FileProvider` *(verified)*、`com.quark.browser.fileprovider` *(verified)*、其余按 `<pkg>.*fileprovider` *(heuristic)* | —（触发 URL 与 HTML 穿透，细分展示名如 Chrome/夸克/Edge） | `globe` / `#64748B` | ❌ / `low` |
| `file-manager` | 文件管理器 | `com.android.documentsui`, `com.google.android.documentsui`, `com.android.fileexplorer`, `com.huawei.hidisk`, `com.coloros.filemanager`, `com.vivo.filemanager`, `bin.mt.plus` | `com.android.providers.downloads.documents`, `com.android.externalstorage.documents` *(verified)* | —（触发文件名与 HTML 穿透） | `folder` / `#78716C` | ❌ / `low` |
| `custom` | 自定义 App | 运行时动态录入 `custom:<pkg>` | 运行时录入精确 `authority` 或前缀 | 可选用户自定义 `urlPrefix` / `domain` | `box` / `#6366F1` | ✅（用户手动确认后） / `low` |

**自定义 App 收录规则**：当收到 `referrerPackage` 或 `uriAuthority` 未命中内置表时，不丢弃原始包名，生成临时 `custom:<packageName>`（`displayName` 优先取 Android `PackageManager` label，不可读时取包名尾段），在首次保存弹窗提供「收录为常用来源」一键操作，写入本地 `customApps[]`。

**补充说明（HTML 内部 `htmlHints`）**：
- `deepseek`: `["chat.deepseek.com", "deepseek"]`
- `chatgpt`: `["chatgpt.com", "chat.openai.com", "openai"]`
- `claude`: `["claude.ai", "anthropic", "claude-artifact"]`
- `gemini`: `["gemini.google.com", "g.co/gemini"]`
- `doubao`: `["doubao.com", "dola.com", "字节跳动", "豆包"]`
- `kimi`: `["kimi.moonshot.cn", "kimi.com", "kimi.ai", "moonshot"]`
- `tongyi`: `["tongyi.aliyun.com", "chat.qwen.ai", "通义千问"]`
- `yuanbao`: `["yuanbao.tencent.com", "腾讯元宝"]`
- `wenxiaoyan`: `["yiyan.baidu.com", "wenxin.baidu.com", "文心一言", "文小言"]`
- `poe`: `["poe.com"]`
- `perplexity`: `["perplexity.ai"]`

> **防误报约束**：像 `"deepseek"` 这类纯单词 hint 仅在 `<meta>`、`<footer>`、前 4KB 注释或 `<a>` URL 中出现时才采信（权重 0.55）；正文里用户正好讨论“DeepSeek 对比 ChatGPT”**不能**改变 `appId`。

---

## 2. 多信号对话指纹提取器

### 2.1 输入契约（`IncomingHtmlPayload` 消费字段）

与 `@core-arch`、`@android-native` 对齐，提取器仅读取如下字段（全部按可选容错处理，缺字段绝不抛错）：

```ts
export interface IncomingHtmlPayload {
  payloadId: string;
  action: 'VIEW' | 'SEND' | 'SEND_MULTIPLE' | 'FILE_HANDLE' | 'SIMULATOR';
  referrerPackage?: string;        // Activity.getReferrer() / EXTRA_REFERRER
  referrerAppLabel?: string;       // PackageManager 读取的来源名（可选）
  uri?: string;                    // 原始 content:// / file:// / https://
  uriAuthority?: string;           // Uri.authority
  uriPath?: string;                // Uri.path
  displayName?: string;            // OpenableColumns.DISPLAY_NAME
  mimeType?: string;
  extraTitle?: string;             // EXTRA_TITLE
  extraSubject?: string;           // EXTRA_SUBJECT
  extraText?: string;              // EXTRA_TEXT（可能含分享链接或整段 HTML）
  clipUrls?: string[];             // 仅用户显式启用剪贴板辅助时传入
  rawHtml: string;                 // 已由编码管线解码后的 UTF-8 文本
  contentHash: string;             // SHA-256（用于去重，由 core-arch 计算）
  receivedAt: number;              // ms 时间戳
  isSimulator?: boolean;
}
```

### 2.2 输出结构（`ConversationFingerprint`）

```ts
export interface ConversationFingerprint {
  appId: string;                   // 最终归属 App ID（已做中转穿透；未识别为 'unknown'）
  appConfidence: number;           // 0 ~ 1
  appSignalSource:
    | 'referrer' | 'authority' | 'url' | 'html_meta' | 'filename' | 'none';
  relayAppId?: string;             // 若经微信/QQ/浏览器/文件管理器转发，保留中转 App ID
  rawReferrer?: string;            // 原始包名/authority，便于收录自定义 App 与排障

  conversationKey?: string;        // 规范化精确指纹，如 'chatgpt:c:67a1f3c2-...'
  conversationKeySource?:
    | 'share_url' | 'html_meta' | 'html_comment' | 'uri_path_id';
  sourceUrl?: string;              // 清洗追踪参数后的原始链接

  conversationTitle?: string;      // 清洗后的可读对话/文档标题
  filenamePattern?: string;        // 去扩展名/去序号/去时间戳后的可复用文件名模板
  keywords: string[];              // 清洗分词后的候选关键词（用于 L2 推荐与匹配，上限 8 个）

  signals: Array<{                 // 可解释性追踪记录（直接供给 Intent 模拟器面板）
    stage: 'app' | 'key' | 'title' | 'pattern';
    source: string;
    value: string;
    confidence: number;
  }>;
  extractedAt: number;
  elapsedMs: number;
}
```

### 2.3 提取性能预算与扫描切片策略

为了在大 HTML（如 5MB ECharts / 单页内联报告）上保持 `< 2ms` 解析延迟：

- **禁止全量 DOMParser**：仅在正则快速路径切片文本上工作。
- **HTML 扫描切片**：`headSlice = rawHtml.slice(0, 32 * 1024)` + `tailSlice = rawHtml.length > 36 * 1024 ? rawHtml.slice(-4 * 1024) : ''`。
- `<title>`、`<h1>`、`<meta>`、`canonical`、`og:url`、顶部 `<!-- ... -->` 注释都在 `headSlice` 提取；底部水印/来源链接在 `tailSlice` 提取。
- **防 ReDoS**：所有 regex 不含嵌套量词，URL 提取前单行截断 2048 字符。

### 2.4 四路信号提取规则

#### A. `appId` 解析与「中转来源穿透」

1. 先分别计算直接来源 `directApp`（`referrerPackage` 1.0 → `uriAuthority` 精确 0.95 / 前缀 0.85 → `customApps` 0.95）。
2. 若 `directApp.kind` 属于 `'relay' | 'browser' | 'file_manager'` 或为空：
   - **继续穿透扫描** `extraText` / `clipUrls` / `sourceUrl`（命中 AI 域名正则 0.78）→ HTML `<meta>`/`<link rel="canonical">`/顶部注释/底部水印域名（0.65）→ 强特征文件名如 `chatgpt_*.html` / `claude-artifact-*.html`（0.45）。
   - 若穿透命中某个 AI App（置信度 ≥ 0.45）：`appId = originAiApp`，同时记录 `relayAppId = directApp.appId`。
   - 若未命中：保留 `appId = directApp.appId ?? 'unknown'`。
3. **效果**：用户从微信打开朋友转发的 ChatGPT HTML，只要文件里保留了 `chatgpt.com/share/...` 或 `<meta>`，依然精准识别为 `chatgpt` 并触发其 L1/L2 绑定！

#### B. `conversationKey` 提取（精确指纹规范化）

严格按优先级提取，命中即停，输出格式 `<appId>:<namespace>:<normalizedId>`：

1. **URL 命中**（来源优先级：`extraText` > `extraSubject` > `uri` > `clipUrls` > `<meta property="og:url">` / `<link rel="canonical">` > `headSlice`/`tailSlice` 中的 `<a>` 与注释 URL）：
   - 先做 URL 清洗：剥离 `utm_*`、`spm`、`fbclid`、`timestamp` 等追踪 query，保留路径与白名单参数（如通义 `sessionId`）。
   - 套用注册表 `urlPatterns`：例如 `https://chatgpt.com/c/67a1f3c2-9b10-4e2a-8c1d-123456789abc?utm_source=app` → `chatgpt:c:67a1f3c2-9b10-4e2a-8c1d-123456789abc`。
   - **不强行合并 `/share/` 与 `/c/`**：二者 ID 体系独立，避免错误撞车。
2. **HTML 元数据 / 内联标记**：
   - 检查 `<meta name="x-conversation-id"|"ai-vault-conversation"|"conversation-id" content="...">`、`data-conversation-id="..."`、`data-chat-id="..."`、`data-thread-id="..."`（值长度 ≥ 8 且非纯数字日期）。
   - 检查顶部 4KB 注释 `<!-- ai-vault: app=claude; conversation=abc123 -->`（支持后续自研导出或用户脚本直通 L1）。
3. **URI 路径会话 ID**：
   - 仅检查路径**目录段**（不含最终文件名，防误认随机临时文件名）中出现的 UUID v4 或 `/(chat|session|conv|thread)/<id>` 段。
4. **防误报黑名单（关键）**：
   - 拒收纯日期/时间戳（如 `20261219`、`1734614400`）、短数字序号（`< 8` 位）。
   - 拒收通用导出临时文件名（如 `export.html`、`index.html`、`download.html`、`{random-uuid}.html`）作为 L1 `conversationKey`。若无其他信号，`conversationKey` 置为 `undefined`，平滑交给 L2/L3。

#### C. `conversationTitle` 提取与清洗

优先级：`extraTitle` → `extraSubject` → `headSlice` `<title>` → 首个 `<h1>`（去标签、截断 80 字）→ 清洗后的 `displayName` 主干。  
清洗管线：HTML 实体反转义 → 折叠空白 → 剥离常见 AI 后缀（如 ` - DeepSeek`、` | ChatGPT`、` - Claude`、` · Kimi`、` - 豆包`、` - 通义千问`）→ 过滤空值/无意义默认标题（如 `Document`、`Untitled`、`index`、`网页`、`HTML`）。

#### D. `filenamePattern` 与 `keywords` 生成

`displayName` 归一化示例：
- `2026Q4_行业研报_Kimi(1).html` → 剥离扩展名 → 剥离 `(1)` / `_2` / `-copy` / `副本` → 剥离 `YYYYMMDD[_HHMMSS]` 与 8+ 位 hex/UUID → 得到 `filenamePattern = "行业研报_Kimi"`。
- 若剥离后为空或属于通用噪声名集合（`index`, `export`, `download`, `answer`, `output`, `chat`, `share`, `page`, `document`, `untitled`），则 `filenamePattern = undefined`（防止 L2 误绑通用名）。
- `keywords`：从 `conversationTitle` + `filenamePattern` 切分（按标点/空白/`_`/`-`），去除停用词与单字符（英文 `< 3` 字符、中文 `< 2` 字符），去重保留前 8 个供用户在 L2 弹窗一键点选。

---

## 3. 三级精准自动匹配优先级链

命中任一级即**直接静默归类并落盘**，跳过选类弹窗，仅展示 4 秒可撤销轻提示。

### 3.1 绑定数据模型（`AiConversationBinding`）

```ts
export type BindingMatchLevel = 'L1' | 'L2' | 'L3';
export type BindingMatchType = 'conversation_key' | 'keyword_rule' | 'active_session';

export interface AiConversationBinding {
  id: string;
  appId: string;                     // 具体 appId 或 'any'（仅 L2 允许 'any'）
  categoryId: string;                // 目标分类 ID
  matchType: BindingMatchType;
  label: string;                     // 用户可读名，如「Rust 学习对话」「Q4 研报」

  // L1 专用
  conversationKey?: string;          // 如 'chatgpt:c:67a1f3c2-...'
  sourceUrl?: string;

  // L2 专用
  titleContains?: string[];          // 任一子串命中（不区分大小写）
  filenamePattern?: string;          // 归一化文件名模板子串命中
  urlContains?: string;              // URL 子串命中

  // L3 专用（每 appId 最多 1 条 isActive === true）
  isActive: boolean;
  expiresAt?: number | null;         // 可选 TTL（默认 null = 长期有效直到切换/解绑）

  // 状态与统计
  enabled: boolean;
  disabledReason?: 'user_paused' | 'category_deleted' | 'expired' | 'superseded';
  priority: number;                  // 用户微调权重，默认 0
  hitCount: number;
  lastHitAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface BindingMatchResult {
  matched: boolean;
  level?: BindingMatchLevel;
  binding?: AiConversationBinding;
  confidence: number;
  reason: string;                    // 人类可读命中说明，如「精确匹配 ChatGPT 对话 ID」
  evaluatedCount: number;
  trace: Array<{
    level: BindingMatchLevel;
    bindingId: string;
    label: string;
    passed: boolean;
    detail: string;
  }>;
}
```

### 3.2 优先级与判定伪代码

预处理：仅筛选 `enabled === true` 且 `categoryId` 存在于当前分类表、且未过期的绑定（过期 L3 自动置 `enabled=false, disabledReason='expired'`）。

1. **L1 · 精确对话 ID / 链接指纹匹配**（`confidence = 0.98`）
   - 条件：`fp.conversationKey !== undefined` 且 `b.matchType === 'conversation_key'` 且 `b.conversationKey === fp.conversationKey`。
   - **跨中转生效**：因 `conversationKey` 已带 AI App 命名空间（如 `chatgpt:share:xxx`），即使经微信转发（`relayAppId = 'wechat'`），依然精准命中！
   - 并列决胜：`priority DESC` → `updatedAt DESC`。

2. **L2 · AI 应用 + 标题 / 文件名 / URL 关键词规则匹配**（`confidence = 0.72 ~ 0.90`）
   - 条件：`b.matchType === 'keyword_rule'` 且 (`b.appId === fp.appId` 或 `b.appId === fp.relayAppId` 或 `b.appId === 'any'`)，且所有**已填写的**条件组均命中（组内关键词默认 OR，不区分大小写）。
   - **防误吞护栏**：单个关键词默认至少 2 个中文字符或 3 个 ASCII 字符（除非用户显式确认）。
   - 特异度打分：
     `score = (b.appId === fp.appId ? 4 : b.appId === fp.relayAppId ? 2 : 0)`  
     `      + (urlHit ? 3 : 0)`  
     `      + (filenamePatternHit ? 2 : 0)`  
     `      + Math.min(matchedTitleKeywords, 3)`  
     `      + Math.min(longestMatchedLen / 10, 1)`
   - 并列决胜：`score DESC` → `priority DESC` → `updatedAt DESC`。

3. **L3 · AI 应用「当前置顶绑定会话（Active Session Binding）」匹配**（`confidence = 0.65`）
   - 条件：`fp.appId !== 'unknown'` 且 `b.matchType === 'active_session'` 且 `b.appId === fp.appId` 且 `b.isActive === true`。
   - **唯一性不变量**：同一 `appId` 下任意时刻最多只允许 **1 条** `isActive === true` 的 L3 绑定；启用/新建某 `appId` 的 L3 时，原子地把同 `appId` 原先活跃的 L3 置为 `isActive = false, disabledReason = 'superseded'`（保留历史名称与 `hitCount`，方便在绑定中心一键切回！）。
   - **中转来源安全阀**：`wechat` / `qq` / `browser` / `file-manager` 默认禁止快捷开启 L3，避免一条临时操作把所有微信 HTML 全部吞进单一分类（仅允许用户在绑定中心经二次确认手动开启，或优先引导用 L2 关键词规则）。
   - **痛点解法**：国产 AI App（如豆包、DeepSeek、腾讯元宝、文小言）导出 HTML 不带对话 ID 时，用户只需在绑定中心点一下「置顶为当前对话 → 某分类」，或首次保存时勾选「绑定此对话」，此后连续导出的所有 HTML 全部免选类静默归入该分类！

**结果落库字段**：每次保存都在 `HtmlDocument` 上记录 `matchedBindingId?`、`matchedLevel?`、`matchReason?`、`sourceAppId`、`relayAppId?`、`conversationKey?`，确保每份文档都「有据可查」。

---

## 4. 首次保存绑定 & 二次免选类状态机与 UX 边界

### 4.1 完整状态机（Mermaid `stateDiagram-v2`）

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> INGESTING: "收到 Intent / 分享 / 模拟器事件"
    INGESTING --> REJECTED: "非有效 HTML 或空内容"
    REJECTED --> IDLE: "轻提示说明原因"

    INGESTING --> DEDUP_HIT: "contentHash 已存在"
    DEDUP_HIT --> VIEWING_WITH_TOAST: "直接打开旧文档 · 提示已保存"

    INGESTING --> FINGERPRINTING: "解码完成 · 切片提取"
    FINGERPRINTING --> MATCHING: "生成 ConversationFingerprint"

    MATCHING --> AUTO_SAVING: "命中 L1 / L2 / L3"
    AUTO_SAVING --> VIEWING_WITH_TOAST: "静默落盘 + hitCount+1 · 启动 4s Toast"

    VIEWING_WITH_TOAST --> VIEWING: "4s 到期未操作（交互时暂停计时）"
    VIEWING_WITH_TOAST --> RECLASSIFY_SHEET: "点「改类 / 切绑」"
    VIEWING_WITH_TOAST --> UNDO_HANDLED: "点「撤销」"
    UNDO_HANDLED --> VIEWING: "移入未分类或回滚版本"

    MATCHING --> FIRST_SAVE_SHEET: "未命中（背景同步渲染 HTML 预览）"
    FIRST_SAVE_SHEET --> SAVING_MANUAL: "选分类（可选同时创建绑定）"
    FIRST_SAVE_SHEET --> SAVING_INBOX: "点「暂存未分类」"
    FIRST_SAVE_SHEET --> RECLASSIFY_SHEET: "新建分类后再保存"

    SAVING_MANUAL --> VIEWING: "落盘 + 创建 L1/L2/L3 + 显示已绑定徽标"
    SAVING_INBOX --> VIEWING: "落盘到未分类（可稍后补绑）"
    RECLASSIFY_SHEET --> VIEWING: "仅改本次 / 同步更新绑定 / 新建更精确规则"
```

### 4.2 首次保存弹窗「默认勾选策略」（零心智负担）

背景**同步渲染** HTML 内容，底部抽屉仅占约 42% 屏高，不阻塞用户先看内容：

| 识别场景 | 弹窗来源徽标 | 绑定开关默认状态 | 默认生成级别 |
| --- | --- | :---: | :---: |
| 命中 `conversationKey`（如 ChatGPT/Claude/Gemini 带链接） | `ChatGPT · 已识别对话` | **默认勾选 `[✓]`** | **L1**（精确对话指纹） |
| AI App（`supportsL3Default=true`）但无 ID（如豆包/DeepSeek） | `豆包 · 未携带对话 ID` | **默认勾选 `[✓]`**，附小字「置顶为当前对话，切换时可一键解绑」 | **L3**（可选切为 L2 关键词） |
| AI App 无 ID 但提取到高价值文件名/标题关键词 | 同上 | 用户可切到「按关键词匹配」并点选推荐词 pill | **L2**（关键词规则） |
| 中转/浏览器/文件管理器（无穿透 AI 信号） | `微信 · 无 AI 特征` | **默认不勾选 `[ ]`**（展开后引导填 L2 关键词，禁默认 L3） | **L2** |
| 完全未知来源 (`unknown`) | `本地文件` | **默认不勾选 `[ ]`** | — |

### 4.3 4 秒可撤销 / 改类轻提示交互细节

- **展示文案**：`✓ 已自动归入「Rust 学习」 · DeepSeek (置顶会话)` + 双按钮：`改类` | `撤销`。
- **倒计时防误失**：默认 `4000ms` 进度条收束；手指按住 / `pointerenter` / 弹窗获焦 / 无障碍读屏时**立即暂停**，松开后重置剩余 `2000ms` 或重新开始。
- **「撤销」语义安全**：
  - 新建文档：移入「未分类」并扣减 `hitCount`（**不直接物理删除**，避免用户手滑丢掉刚打开的 HTML，二次确认才删）。
  - 更新旧版本：回滚至上一个版本快照。
- **「改类」纠正闭环**（3 个 1 tap 选项）：
  1. `仅修改这一篇`（不动绑定规则，适用偶发跑偏）
  2. `把「XX」绑定改到新分类`（原位更新 `binding.categoryId`）
  3. `新建更精确规则`（如 L3 误收了新话题，快捷用当前 `conversationKey` 或关键词创建 L1/L2 覆写之）

### 4.4 真实世界 UX 边界情况矩阵

| # | 边界场景 | 处理策略 |
| --- | --- | --- |
| 1 | 重复打开同一 HTML（`contentHash` 相同） | 不产生重复副本；直接打开已有文档并轻提示「已在「XX」分类中」；若当前有新绑定规则且分类不同，提示一键移动。 |
| 2 | 同一对话导出更新版 HTML（同 `conversationKey`/L3，hash 不同） | 自动归入绑定分类，按 `@core-arch` 版本策略追加版本或覆盖更新，并在 Toast 显示「已更新」。 |
| 3 | 目标分类被重命名 | 绑定存 `categoryId` 不存名称，自动同步生效，零影响。 |
| 4 | 目标分类被删除 | 绑定置为 `enabled=false, disabledReason='category_deleted'`，不崩溃、不自动建垃圾分类；下次命中时回退首次弹窗并提示原绑定已暂停。 |
| 5 | 用户在豆包换了新话题，L3 仍绑着旧分类 | 静默落盘 + 4s Toast「改类 / 切绑」1 秒纠正；绑定中心置顶显示当前活跃 L3 开关（支持 `永久 / 仅今天 / 1小时后自动暂停` TTL）。 |
| 6 | 微信/QQ 转发 AI 生成的 HTML | 先穿透 HTML 内部 URL/meta/水印；命中 AI 则按原 AI App 匹配 L1/L2；未命中则按 `wechat`/`qq` 处理且不默认开 L3。 |
| 7 | 同一篇 HTML 同时满足 L1 与 L3（且目标分类不同） | 严格 `L1 > L2 > L3`，Toast 明确标出 `精确对话` 徽标解释原因。 |
| 8 | 一次多选分享 (`ACTION_SEND_MULTIPLE`) 或连续快速打开多份 | 串行入队逐份执行指纹提取与匹配；多份均自动归类时合并 Toast：「已自动归类 N 份 HTML · 查看明细」。 |
| 9 | 误点打开非 HTML 文件（如 `.txt`/`.json` 或空流） | 在 `INGESTING` 拦截，不进入指纹与绑定引擎，不计入 `hitCount`。 |
| 10 | 从文件管理器打开浏览器下载的 AI HTML（referrer 被抹平） | 依赖 HTML 穿透 + 文件名模式；无法识别时允许用户在查看器「补绑来源/规则」。 |
| 11 | 隐私与迁移 | 规则与匹配 100% 本地 IndexedDB 离线运行；导出/导入备份 JSON 时完整保留 `bindings` 与 `customApps`。 |
| 12 | 剪贴板辅助 | 仅在设置开启「手动检测剪贴板链接」或点击弹窗「从剪贴板读取链接」时读取一次，绝不在启动时静默读取。 |

---

## 5. 内置「多 AI 应用 Intent 模拟器」设计

### 5.1 定位与入口

- **零伪造逻辑**：模拟器构造真实 `IncomingHtmlPayload`（`action: 'SIMULATOR', isSimulator: true`），**直接调用正式核心入口** `AppController.ingestIncomingHtml(payload)`，与 Android 原生 Kotlin 桥接共享 100% 同一条指纹、匹配、落盘、Toast 管线。
- **入口克制**：收在「绑定中心 / 设置 → 实验室：多 AI Intent 模拟器」，不占用首页常规导航或卡片空间；生产包可保留（便于用户在首次使用时 10 秒体验绑定效果），并支持一键清理所有 `isSimulator` 测试文档。

### 5.2 手机竖屏精简线框图

```text
┌────────────────────────────────────┐
│ ‹  Intent 模拟器        [清理测试] │
├────────────────────────────────────┤
│ 1. 选择来源预设                    │
│ [DS][GPT][Claude][Gemini][豆包]    │
│ [Kimi][微信中转][未知残缺]         │
│                                    │
│ 2. 发送场景                        │
│ (●) 首次未知  ( ) 同对话第2次      │
│ ( ) 同App新话题  ( ) 微信转发穿透  │
│                                    │
│ 3. Payload 微调（折叠/展开）       │
│ 文件名: doubao_export(1).html      │
│ 标题:   前端动效方案               │
│ 链接:   (无)                       │
│ HTML:   <!doctype html>... [预览]  │
│                                    │
│   [   ▶ 模拟发送到 HTML Vault   ]  │
├────────────────────────────────────┤
│ 4. 实时追踪面板（Trace）           │
│ 识别: doubao (authority 0.85)      │
│ 指纹: key=无 · pattern=doubao_exp  │
│ 匹配: L1 跳过 → L2 0条 → L3 命中!  │
│ 结果: 自动归入「工作方案」 (0.8ms) │
└────────────────────────────────────┘
```

### 5.3 内置 8 个核心预置场景

| # | 预设名 | 模拟包名 / Authority | 关键信号 | 验证目标 |
| --- | --- | --- | --- | --- |
| 1 | `DeepSeek · 无 URL 导出` | `com.deepseek.chat` / `com.deepseek.chat.fileprovider` | 通用文件名 `answer_20261219.html`，无链接 | L3 置顶会话绑定 & 二次免选类 |
| 2 | `ChatGPT · 带对话链接` | `com.openai.chatgpt` | `extraText: https://chatgpt.com/c/67a1f3c2-9b10-4e2a-8c1d-123456789abc?utm_source=app` | URL 清洗 + L1 精确 UUID 命中 |
| 3 | `Claude · Artifact 导出` | `com.anthropic.claude` | `<meta name="ai-vault-conversation" content="art-998122">` + `<title>看板 - Claude</title>` | HTML meta 提取 L1 + 标题后缀清洗 |
| 4 | `Gemini · 分享链接` | `com.google.android.apps.bard` | `extraText: https://g.co/gemini/share/a11893e12cb1` | `g.co` 短链 L1 识别 |
| 5 | `豆包 · 连续两次无 ID 导出` | `com.larus.nova` | 第 1 次 `doubao_export.html` → 第 2 次 `doubao_export(1).html` | 序号归一化 + L3 零弹窗静默归类 |
| 6 | `Kimi · 关键词长文报告` | `com.moonshot.kimichat` | `displayName: 2026Q4_行业研报_Kimi.html` | 文件名模板与推荐关键词提取 + L2 匹配 |
| 7 | `微信 · 转发的 ChatGPT HTML` | `com.tencent.mm` / `com.tencent.mm.external.fileprovider` | HTML 含 `https://chatgpt.com/share/09b018fe-...` | **中转穿透**（`appId=chatgpt`, `relayAppId=wechat`）+ 跨中转 L1 命中 |
| 8 | `边界 · 未知来源残缺片段` | 无 referrer / 无 authority | 仅 `<div><h3>临时草稿</h3></div>` | 安全降级 `unknown` + 默认不勾选绑定 |

### 5.4 后续单测验收清单（Vitest，开发阶段落地）

1. 11 款 AI App + 微信/QQ/浏览器/文件管理器的 `referrer` / `authority` / URL 正则全覆盖。
2. 中转穿透：微信转发含 ChatGPT/Claude URL 的 HTML 必须识别出 `appId` 与 `relayAppId`，且正文纯文本提到 `"DeepSeek"` 不得误判 `appId`。
3. 防误报：纯日期文件名、随机 UUID 临时文件名、单字关键词不得误命中 L1/L2。
4. 优先级：`L1 > L2 > L3` 冲突用例；同 `appId` 启用新 L3 时旧 L3 原子置为 `superseded`。
5. 边界用例：分类删除后自动暂停绑定、TTL 过期跳过、4s Toast 撤销回滚不删数据。
6. 性能：5MB 合成 HTML 指纹提取耗时 `< 5ms`（只扫描前 32KB + 后 4KB）。

---

## 6. 与共享控制器（`AppController`）的最小接口对齐

本模块只需以纯 TS 模块形式挂载在核心层（例如未来 `src/core/aiRegistry.ts`、`src/core/fingerprint.ts`、`src/core/bindingMatcher.ts`），供 `AppController` 统一调用，三套前端方案（A/B/C）**完全无需各自实现任何匹配逻辑**：

- `resolveFingerprint(payload, customApps): ConversationFingerprint`
- `matchBinding(fp, bindings, categories, now): BindingMatchResult`
- `upsertActiveSessionBinding(bindings, newBinding): AiConversationBinding[]`（保证同 `appId` 最多 1 条 `isActive`）
- `getSimulatorPresets(): SimulatorPreset[]`

> 文档边界：本文件未修改任何其他文件，未编写任何业务代码。待 `@core-arch` 与 `@android-native` 汇总后，仅需核对 `IncomingHtmlPayload` / `AiConversationBinding` 字段名即可直接进入实现阶段。
