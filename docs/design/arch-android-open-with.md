# HTML Vault · 手机端全应用兼容接入与原生 Android 桥接设计

> 阶段：仅设计（不改业务代码）。目标：在手机端任意 App 中点击「用其他应用打开 / 分享到」HTML 后，**零丢失、零权限弹窗、秒级落盘永久保存并即刻查看**，同时避免误劫持非 HTML 文件与 WebView OOM/ANR。

---

## 1. Android `AndroidManifest.xml` 全量 Intent Filter 矩阵

### 1.1 Activity 与组件划分

- **`MainActivity`**：`android:exported="true"`、`android:launchMode="singleTask"`、`android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"`。
  - 采用 `singleTask` 的原因：从微信/QQ/AI App 多次打开 HTML 时复用同一实例，走 `onNewIntent()`，避免堆叠多个 WebView 进程内存爆炸，且不把 HTML Vault 压入调用方任务栈导致返回键串栈。
  - **注意**：`singleTask` 下 `onNewIntent()` 时 `Activity.getReferrer()` 会保留首次启动时的旧值，必须先读新 Intent 的 `EXTRA_REFERRER` / `Uri.authority`（见 §2.3）。
- **`HtmlFallbackOpenAlias`（`<activity-alias>`，指向 `MainActivity`）**：专门承载 `application/octet-stream` 与无扩展名 `text/plain` 的 `ACTION_VIEW`，用户可在 App 设置中一键开关（`PackageManager.setComponentEnabledSetting`），兼顾「微信/QQ 未知类型兜底捕获」与「减少系统打开方式列表噪音」。
  - 说明：现代 Android 对隐式 `startActivity` 选择器已忽略 `android:priority`，**不要依赖 priority 控序**，正确做法是主 Activity 精确匹配 + `<activity-alias>` 可控兜底 + 代码层二次嗅探拦截。

### 1.2 全量 Intent Filter 矩阵

| 场景 | Action | MIME Type | Scheme / Host / Path | 承载组件 | 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 明确 HTML/MHTML（含无扩展名 `content://`） | `ACTION_VIEW` | `text/html`, `application/xhtml+xml`, `multipart/related`, `message/rfc822` | `content` / `file`（不限 path） | `MainActivity` | 高置信度，无误劫持风险 |
| 任意 MIME 但带 HTML 扩展名（含 `octet-stream`） | `ACTION_VIEW` | `*/*` | `content` / `file` + `host="*"` + `.html/.htm/.xhtml/.mhtml/.mht`（含大写与多点） | `MainActivity` | 覆盖 `application/octet-stream` 与错误 MIME 的 HTML 文件 |
| **无 MIME (`type == null`)** 但带 HTML 扩展名 | `ACTION_VIEW` | *不声明 `mimeType`* | `content` / `file` + `host="*"` + 同上扩展名 | `MainActivity` | **关键坑**：`mimeType="*/*"` 不会匹配 `type == null` 的 Intent，必须单独建 Filter |
| 微信/QQ 等无扩展名未知类型 / 纯文本 HTML | `ACTION_VIEW` | `application/octet-stream`, `text/plain` | `content` / `file`（不限 path） | `HtmlFallbackOpenAlias` | 默认启用（可关），靠 §1.4 二次嗅探优雅拒绝非 HTML |
| 分享单个 HTML 文件或源码文本 | `ACTION_SEND` | `text/html`, `application/xhtml+xml`, `multipart/related`, `message/rfc822`, `text/plain`, `application/octet-stream`, `*/*` | 无 `<data scheme>`（文件在 `EXTRA_STREAM` / `ClipData`） | `MainActivity` | 兼容 AI App 直接分享 HTML 附件或大段 HTML/Markdown 代码块 |
| 批量分享多个 HTML 文件 | `ACTION_SEND_MULTIPLE` | 同上（去掉 `text/plain` 或保留以兼容文本+附件） | 无 `<data scheme>` | `MainActivity` | 兼容文件管理器/下载列表多选分享 |

> **禁止声明**：不接管 `http://`、`https://` 的 `ACTION_VIEW`（避免劫持系统浏览器）；不需要 `READ_EXTERNAL_STORAGE` / `MANAGE_EXTERNAL_STORAGE`（`content://` 临时授权即可零权限读流）。

### 1.3 Manifest 关键 XML 片段与真实踩坑点

```xml
<!-- Android 11+ (API 30) 包可见性：不声明则无法读取来源 App 名称/图标 -->
<queries>
    <package android:name="com.tencent.mm" />
    <package android:name="com.tencent.mobileqq" />
    <package android:name="com.deepseek.chat" />
    <package android:name="com.openai.chatgpt" />
    <package android:name="com.anthropic.claude" />
    <package android:name="com.google.android.apps.bard" />
    <package android:name="com.larus.nova" />         <!-- 豆包 -->
    <package android:name="com.moonshot.kimichat" />   <!-- Kimi -->
    <package android:name="com.aliyun.tongyi" />       <!-- 通义千问 -->
    <package android:name="com.tencent.hunyuan.app.chat" /> <!-- 腾讯元宝 -->
    <package android:name="com.android.chrome" />
    <package android:name="com.microsoft.emmx" />
    <package android:name="com.quark.browser" />
    <package android:name="mark.via" />
    <!-- 兜底：允许在误开非 HTML 时查询「用其他应用打开」候选 -->
    <intent>
        <action android:name="android.intent.action.VIEW" />
        <data android:scheme="content" android:mimeType="*/*" />
    </intent>
</queries>

<activity android:name=".MainActivity"
    android:exported="true"
    android:launchMode="singleTask"
    android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode">

    <!-- F1: 明确 HTML/MHTML MIME（兼容无扩展名 content://） -->
    <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <category android:name="android.intent.category.BROWSABLE" />
        <data android:scheme="content" />
        <data android:scheme="file" />
        <data android:mimeType="text/html" />
        <data android:mimeType="application/xhtml+xml" />
        <data android:mimeType="multipart/related" />
        <data android:mimeType="message/rfc822" />
    </intent-filter>

    <!-- F2: 任意 MIME + 扩展名匹配（API 31+ 用 pathSuffix；旧版用多点 pathPattern） -->
    <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:scheme="content" />
        <data android:scheme="file" />
        <data android:host="*" />
        <data android:mimeType="*/*" />
        <!-- API 31+ 精确后缀（忽略路径中的点号数量，但仍区分大小写） -->
        <data android:pathSuffix=".html" />
        <data android:pathSuffix=".htm" />
        <data android:pathSuffix=".xhtml" />
        <data android:pathSuffix=".mhtml" />
        <data android:pathSuffix=".mht" />
        <data android:pathSuffix=".HTML" />
        <data android:pathSuffix=".HTM" />
        <!-- API 24-30 多点文件名回退（以 .html/.htm 为例，其余后缀同理） -->
        <data android:pathPattern=".*\\.html" />
        <data android:pathPattern=".*\\..*\\.html" />
        <data android:pathPattern=".*\\..*\\..*\\.html" />
        <data android:pathPattern=".*\\..*\\..*\\..*\\.html" />
        <data android:pathPattern=".*\\.htm" />
        <data android:pathPattern=".*\\..*\\.htm" />
        <data android:pathPattern=".*\\.xhtml" />
        <data android:pathPattern=".*\\.mhtml" />
        <data android:pathPattern=".*\\.mht" />
        <!-- 微信/QQ 重复下载重命名后缀，如 report.html.1 -->
        <data android:pathPattern=".*\\.html\\.[0-9]" />
    </intent-filter>

    <!-- F3: MIME 为空但路径带 HTML 扩展名（独立 Filter，不可与 mimeType="*/*" 合并） -->
    <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:scheme="content" />
        <data android:scheme="file" />
        <data android:host="*" />
        <!-- 复用与 F2 相同的 pathSuffix / pathPattern 集合 -->
    </intent-filter>

    <!-- F4: ACTION_SEND / ACTION_SEND_MULTIPLE（严禁加 scheme/path） -->
    <intent-filter>
        <action android:name="android.intent.action.SEND" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="text/html" />
        <data android:mimeType="application/xhtml+xml" />
        <data android:mimeType="multipart/related" />
        <data android:mimeType="message/rfc822" />
        <data android:mimeType="text/plain" />
        <data android:mimeType="application/octet-stream" />
        <data android:mimeType="*/*" />
    </intent-filter>
    <intent-filter>
        <action android:name="android.intent.action.SEND_MULTIPLE" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="text/html" />
        <data android:mimeType="application/xhtml+xml" />
        <data android:mimeType="multipart/related" />
        <data android:mimeType="message/rfc822" />
        <data android:mimeType="application/octet-stream" />
        <data android:mimeType="*/*" />
    </intent-filter>
</activity>

<!-- 供 openWithOtherApp() 导出误触非 HTML 文件给其他 App（授权访问 filesDir/html_vault/blobs/） -->
<provider
    android:name="androidx.core.content.FileProvider"
    android:authorities="${applicationId}.vault.fileprovider"
    android:exported="false"
    android:grantUriPermissions="true">
    <meta-data
        android:name="android.support.FILE_PROVIDER_PATHS"
        android:resource="@xml/vault_file_paths" />
</provider>

<!-- F5: 可开关的兜底别名（捕获微信/QQ 等无扩展名 octet-stream / text/plain） -->
<activity-alias
    android:name=".HtmlFallbackOpenAlias"
    android:targetActivity=".MainActivity"
    android:label="HTML Vault（通用）"
    android:exported="true"
    android:enabled="true">
    <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:scheme="content" />
        <data android:scheme="file" />
        <data android:mimeType="application/octet-stream" />
        <data android:mimeType="text/plain" />
    </intent-filter>
</activity-alias>
```

**已规避的 4 个高频 Android 暗坑**：
1. **`pathPattern` 漏配 `android:host="*"`**：Android 会静默忽略全部 `pathPattern`。
2. **多点文件名匹配失败**：`foo.v1.2.html` 在 `.*\\.html` 下无法匹配，必须叠加 `pathSuffix`（API 31+）与 1~4 层多点 `pathPattern`；且二者**区分大小写**（`minSdk` 若定为 26+，可直接改用 `pathAdvancedPattern` 精简清单）。
3. **微信/QQ 重复后缀 `*.html.1`**：需在 `pathPattern` 及二次嗅探中剥离 `.\d+$` 再识别扩展名。
4. **`mimeType="*/*"` 不匹配 `null` MIME**：F3 独立无 `mimeType` Filter 专门兜底。

### 1.4 非 HTML 误触拦截：三级二次嗅探策略

用户若误用 HTML Vault 打开 PDF/图片/压缩包/纯聊天记录，**严禁直接入库污染库容**，按以下三级快速判定（仅读头部 64 KB）：

| 层级 | 检查内容 | 判定结果 (`sniffVerdict`) | 交互处理 |
| :--- | :--- | :--- | :--- |
| **L0 扩展名与 MIME 黑名单** | `image/*`、`video/*`、`audio/*`、`application/pdf`、`application/zip`、`application/x-rar*`，或明确非 HTML 扩展名（`.pdf/.png/.jpg/.docx/.xlsx/.apk/.zip/.mp4`） | `non-html` | 不读正文，立即弹轻卡提示「非 HTML 文件，未保存」 |
| **L1 魔数与二进制检测** | 前 1 KB 魔数：`%PDF`、`89 50 4E 47`(PNG)、`FF D8 FF`(JPEG)、`50 4B 03 04`(ZIP/Office/APK)、`1F 8B`(GZIP)、`GIF8`、`SQLite`、ELF；前 8 KB 含 NUL 字节且非 UTF-16 BOM | `non-html` | 同上，并提供「用其他应用打开」（`EXTRA_EXCLUDE_COMPONENTS` 排除本 App 防死循环） |
| **L2 文本/HTML/MHTML 嗅探** | 按 §2.4 编码检测解码前 64 KB：① 含 `MIME-Version:` + `multipart/related`/`text/html` → `mhtml`；② 含 `<!doctype html` / `<html` / `<head` / `<body` / `<script` / `<style` / `<svg` / `<canvas` / `<div`…`</div>` → `html`；③ `ACTION_SEND` 的 `text/plain` 含 ```` ```html ... ``` ```` 代码块 → 提取内部 HTML 为 `snippet-extracted`；④ 仅 `http(s)://` URL → `url-only`；⑤ 其余纯文本 → `plain-text` | `html` / `mhtml` / `snippet-extracted` / `url-only` / `plain-text` | 前三者自动保存并打开；`url-only` 提示未含 HTML 正文，提供「存为链接卡片 / 浏览器打开 / 取消」；`plain-text` 提示并给「仍存为文本片段 / 关闭 / 用其他应用打开」 |

---

## 2. 原生 Kotlin 桥接设计（3 个核心类）

```
android/app/src/main/java/com/htmlvault/app/
├── MainActivity.kt              # 生命周期入口、防重放、render process 兜底
├── HtmlIntentBridgePlugin.kt    # Capacitor 6 插件：队列推送、ACK、分块读取、设置别名开关
└── HtmlFileVault.kt             # 后台 IO 拷流落盘、溯源提取、编码嗅探、SHA-256、持久化队列
```

### 2.1 冷/热启动防丢失队列机制

**核心问题**：冷启动时 `MainActivity.onCreate()` 收到 Intent 远早于 React/WebView 就绪；热启动或系统杀进程重建时也极易丢失 Intent 或因屏幕旋转重复入库。

```
onCreate / onNewIntent
  │
  ├─ 1. 过滤重放：若 (intent.flags & FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
  │     或 intent.getBooleanExtra("_hv_consumed", false) == true → 忽略
  │     处理后立即标记 intent.putExtra("_hv_consumed", true) 并 setIntent(intent)
  │
  ├─ 2. 立即交由 HtmlFileVault.captureIntentAsync(activity, intent)
  │     高优先级单线程 IO Executor 立刻打开 ContentResolver 流拷盘
  │     (不阻塞主线程，同时抢在临时 FileProvider 授权失效前完成读取)
  │
  ├─ 3. 落盘完成：字节流写入 filesDir/html_vault/blobs/<captureId>.raw
  │     原子追加元数据到 filesDir/html_vault/pending_queue.json (.tmp → renameTo)
  │
  ├─ 4. 若 JS 已调用 markReady() → notifyListeners("incomingHtml", payload)
  │     否则保留在 pending_queue.json（即使 App 中途被系统杀死也不会丢）
  │
  └─ 5. JS 层启动 / App Resume 时主动调用 drainPending()
        核心层写入 IndexedDB 成功 → 调 ackIncoming({ ids }) 删除队列记录（至少一次 + idempotent 去重）
```

### 2.2 `content://` 临时授权抢读与永久落盘

- **为什么必须第一时间拷贝**：微信/QQ/Chrome/AI App 授予的 `FLAG_GRANT_READ_URI_PERMISSION` 仅在本次 Intent 活跃窗口有效，用户切回原 App、系统回收缓存或重启手机后 URI 即刻失效（报 `SecurityException` 或 `FileNotFoundException`）。
- **抢读策略**：
  1. 若 Intent 含 `FLAG_GRANT_PERSISTABLE_URI_PERMISSION`，先 `try { contentResolver.takePersistableUriPermission(uri, FLAG_GRANT_READ_URI_PERMISSION) }`（为慢速云盘 `DocumentsProvider` 买保险，失败静默忽略）。
  2. 收到 Intent **当场**提交高优先级 IO 任务（`Executors.newSingleThreadExecutor`），第一时间 `contentResolver.openInputStream(uri)`，以 64 KB buffer 边拷贝至 `blobs/<captureId>.raw.tmp` 边更新 `MessageDigest("SHA-256")` 和前 64 KB 嗅探缓冲，完成后原子 `renameTo(<captureId>.raw)`。
  3. 对 `ACTION_SEND` 纯文本（`EXTRA_TEXT` / `EXTRA_HTML_TEXT`），同样直接以 UTF-8 写入 `blobs/<captureId>.raw`，避免大文本塞入 `SharedPreferences` 或触发 Android Binder 1 MB `TransactionTooLargeException`。
  4. **单文件大小保护**：流式拷贝硬上限默认 `100 MB`（防异常流撑爆存储），超限删除 `.tmp` 并推送带 `error: "FILE_TOO_LARGE"` 的结果给前端提示。
  5. **`ACTION_SEND_MULTIPLE`**：遍历 `EXTRA_STREAM` 与 `ClipData`（对 `data` / `EXTRA_STREAM` / `ClipData` 同一 URI 去重），逐个独立 `try/catch`，单个损坏不阻塞同批其余文件。
  6. **API 33+ 兼容**：使用 `IntentCompat.getParcelableExtra` / `IntentCompat.getParcelableArrayListExtra`，消除 `TIRAMISU` 废弃 API 报错。

### 2.3 来源溯源提取优先级（兼容国产 ROM 抹去 Referrer）

Xiaomi/HyperOS、Huawei/HarmonyOS、OPPO/ColorOS、vivo/OriginOS 与微信经常剥离 `referrer`，按**可信度从高到低**提取全量原始信号，原封不动交给核心层的 AI 对话绑定引擎匹配：

1. **`Intent.EXTRA_REFERRER` / `EXTRA_REFERRER_NAME`**：提取包名（`android-app://com.xxx`）或 URL；**在 `onNewIntent` 中权重高于 `Activity.getReferrer()`**。
2. **`Activity.getReferrer()`**（API 22+）：仅冷启动首次 `onCreate` 可靠（标记 `referrerConfidence: "high"`）；`onNewIntent` 且无 `EXTRA_REFERRER` 时标记 `"low"`，防止误归到上一次打开本 App 的软件。
3. **`Uri.authority`**（最难被 ROM 抹除）：如 `com.tencent.mm.external.fileprovider`、`com.android.chrome.FileProvider`，直接映射来源包名/App 特征。
4. **`ClipData`**：检查 `description.label`、`item.uri`、`item.text`、`item.htmlText`（部分 App 仅在 `ClipData` 留存来源与标题）。
5. **`Intent.EXTRA_TITLE` / `EXTRA_SUBJECT` / `EXTRA_TEXT` / `EXTRA_HTML_TEXT`**：提取分享标题、AI 对话链接、artifact 名称与内嵌 HTML 片段。
6. **`OpenableColumns.DISPLAY_NAME` & `SIZE`**：`contentResolver.query()` 必须包在 `try/catch`（部分第三方 Provider 会抛 `UnsupportedOperationException` / `SecurityException` 或返回空 Cursor），失败依次回退 `uri.lastPathSegment`（URL Decode）→ HTML `<title>` → 时间戳默认名。自动识别并剥离 `.html.1` 等微信/QQ 重复后缀保留原始名与归一化名。

### 2.4 编码检测、大文件与防 ANR / OOM

- **全部 I/O 离主线程**：拷流、SHA-256、嗅探、转码均在 IO 线程；主线程零磁盘操作。
- **编码嗅探（仅针对头部 64 KB 样本，绝不 `readBytes()` 全量读入）**：
  1. BOM 优先：`EF BB BF` → `UTF-8`；`FF FE` → `UTF-16LE`；`FE FF` → `UTF-16BE`。
  2. 严格 UTF-8 字节校验（含非 ASCII 且合法 → `UTF-8`）。
  3. 扫描 `<meta charset="...">` / `http-equiv="Content-Type"` 或 MHTML `Content-Type`；`gb2312`/`gbk` 统一升级为 **`GB18030`**（超集兼容）。
  4. UTF-8 校验失败且命中 GB 双字节特征 → `GB18030`（覆盖 Windows/微信/QQ 大量中文旧网页）；否则兜底 `ISO-8859-1`。
  - `.raw` 永远保留原始字节不损坏，前端查看器支持手动切换编码重解（`UTF-8` / `GB18030` / `Big5` / `Shift_JIS` / `UTF-16`）。
- **防 Capacitor Bridge OOM（严禁大 HTML 走 base64 JSON 返回）**：
  - **≤ 2 MB（绝大多数文件）**：插件仅返回轻量 JSON 元数据，JS 通过 `Capacitor.convertFileSrc(vaultPath)`（走 `WebViewLocalServer` 流式 `InputStream`）`fetch()` 字节流读取后，放入 **`sandbox="allow-scripts"`**（**不加 `allow-same-origin`**！）的 `iframe srcdoc` / Blob URL 渲染，隔离宿主 IndexedDB。
  - **> 2 MB（超大单文件 / MHTML）**：元数据仅附前 128 KB 预览片段；源码视图通过 `readChunk(vaultPath, offset, length)` 分块按需读取；查看器弹省内存提示，并在 `MainActivity` 覆写 `WebViewClient.onRenderProcessGone()`，恶意/死循环 Canvas HTML 崩掉渲染进程时优雅重建 WebView，不丢任何已保存数据。
- **插件方法契约（`HtmlIntentBridge`）**：

| 方法 / 事件 | 入参 → 返回 | 说明 |
| :--- | :--- | :--- |
| `markReady()` | `void → void` | JS 层监听挂载完成，允许原生推送新事件 |
| `drainPending()` | `void → { items: IncomingHtmlPayload[] }` | 取出 `pending_queue.json` 全部未确认项 |
| `ackIncoming()` | `{ ids: string[] } → void` | JS 落库 IndexedDB 后确认删除待处理项 |
| `readChunk()` | `{ vaultPath, offset, length } → { base64, eof, totalBytes }` | 大文件分块读 / 手动重解编码（每次 ≤ 512 KB） |
| `deleteVaultFile()` | `{ vaultPath } → void` | 文档彻底删除时同步清理私有目录 blob |
| `pickHtmlFiles()` | `{ multiple: boolean } → { items: IncomingHtmlPayload[] }` | 调用系统 SAF `ACTION_OPEN_DOCUMENT` 手动批量导入 |
| `setFallbackAliasEnabled()` | `{ enabled: boolean } → void` | 开关 `HtmlFallbackOpenAlias`（未知类型兜底捕获） |
| `openWithOtherApp()` | `{ vaultPath, mimeType, displayName } → void` | 误开非 HTML 时经本 App `FileProvider` 转发外部 App（排除自身） |
| Event: `incomingHtml` | `IncomingHtmlPayload` | 热启动新捕获即刻推送 |

**`IncomingHtmlPayload` 原生输出核心字段**（与共享 TS 契约一致，camelCase）：
`captureId`, `receivedAt`, `action` (`VIEW` | `SEND` | `SEND_MULTIPLE` | `SAF_PICK`), `vaultPath`, `byteLength`, `sha256`, `mimeType`, `displayName`, `normalizedFileName`, `originalUri`, `uriAuthority`, `uriPath`, `referrerPackage`, `referrerConfidence` (`high` | `medium` | `low`), `extraReferrer`, `extraTitle`, `extraSubject`, `extraText`（截断预览 ≤ 16 KB，全文存 `vaultPath`）, `extraHtmlText`（截断预览 ≤ 16 KB）, `detectedCharset`, `sniffVerdict` (`html` | `mhtml` | `snippet-extracted` | `url-only` | `plain-text` | `non-html`), `headSnippet` (≤ 64 KB 解码文本用于快速提 `<title>` / meta / AI 指纹), `error?`。

---

## 3. 常见手机 App 适配清单与特殊处理

| App / 类别 | 常见传递方式与 MIME 特征 | 真实踩坑点 | 本方案对应处理 |
| :--- | :--- | :--- | :--- |
| **微信 (WeChat)** | `ACTION_VIEW`；`application/octet-stream` 或 `text/html`；`com.tencent.mm.external.fileprovider` | Android 11+ Scoped Storage 禁读 `/Android/data/com.tencent.mm/`；常带 `.html.1` 重复后缀；剥离 `EXTRA_REFERRER`；临时缓存随时被清理 | 仅走 `content://` 实时拷流落盘；F2/F5 覆盖；剥离 `.\d+$`；靠 `uriAuthority` 溯源微信 |
| **QQ / TIM** | `ACTION_VIEW` / `ACTION_SEND`；`application/octet-stream` 或 `text/plain`；`com.tencent.mobileqq.fileprovider` | 同上 `.1` 后缀与无 MIME/错 MIME；文件助手转发易走 `ACTION_SEND`；常被默认绑到 QQ 浏览器/WPS | F2/F4/F5 全覆盖；应用内提示如何清除默认打开方式 |
| **Chrome / Edge** | 下载项「打开方式」为 `text/html` 或离线页 `.mhtml`（`multipart/related`/`message/rfc822`）；右上角「分享」为 `ACTION_SEND` `text/plain`（仅 URL） | 右上角分享只给链接不给 HTML 正文 | F1 接住 `.mhtml`；`url-only` 不静默抓私链，弹轻提示引导「下载离线页/用其他应用打开」 |
| **Via / 夸克 / UC** | 导出 HTML/MHTML 后调用打开；夸克部分下载为 `application/octet-stream` 且藏在私有 `FileProvider` | 部分国产浏览器优先用内置阅读器打开，需点「更多/其他应用」 | F1/F2/F5 + 溯源 `uriAuthority` 识别浏览器来源 |
| **DeepSeek** | 导出 `.html` 文件走 `text/html`，或直接分享回复文本（含 ```` ```html ```` 代码块） | 内嵌预览导出的临时文件关闭即删；分享文本混杂说明文字+代码 | 拷流持久化 + L2 从 `text/plain` 自动提取 fenced HTML 代码块（`snippet-extracted`） |
| **豆包 / Kimi / 通义千问 / 腾讯元宝 / 文小言** | 导出 HTML 附件（`text/html` / `octet-stream`），或分享代码块/对话链接，或内置 WebView「用其他应用打开」 | **常不带对话 ID、文件名随机**，甚至无 `referrer` | 提取 `EXTRA_TITLE`/`SUBJECT` 与 HTML `<title>`；缺 ID 时无缝交由核心层「L3 活跃对话绑定通道」自动归类 |
| **ChatGPT / Claude / Gemini** | Artifact/Canvas 下载 `.html`（`text/html` 或 `text/plain`）或直接分享代码 | `EXTRA_SUBJECT` 常为 Artifact 标题；临时 `FileProvider` 权限短 | 完整透传 `EXTRA_*`、`uriAuthority` 与 `headSnippet` 给绑定引擎 |
| **系统文件管理器（小米/华为/OPPO/vivo/Google Files/MT）** | `ACTION_VIEW` 或 `ACTION_SEND_MULTIPLE`；老工具偶发 `file://` | 国产 ROM 常默认用系统「HTML 查看器」或自带浏览器接管，隐藏第三方入口；部分管理器路径含多层 `.` | `file://` 与多点 `pathPattern` 兼容；App 内置「找不到 HTML Vault？」4 步排障引导（清默认 / 更多应用 / 开启未知类型兜底 / 改用分享） |

> **排障引导页要点**：① 系统设置清除默认 HTML 查看器；② 选择器展开「更多/其他应用」；③ 微信/QQ 文件若仍不显示，确认已开启「未知类型兜底捕获」；④ 任意 App 的「分享 → HTML Vault」作为双保险入口。

---

## 4. PWA / iOS 补充策略与 Android APK 构建方案

### 4.1 PWA 与 iOS 策略（P1/P2，务实克制）

- **PWA（现有 `public/manifest.webmanifest` 已预置 `file_handlers` 与 `share_target`）**：
  - **关键缺口修复**：现有 `share_target` 配置为 `POST /?share-target=1`（`multipart/form-data`，文件字段 `html`），**必须注册 Service Worker 拦截该 POST 请求**，解析 `formData` 写入 IndexedDB（或暂存 Cache API）后 `303` 重定向至 `/?share-received=<id>`，否则浏览器会直接 404/丢数据。
  - `file_handlers` 在桌面端 Chrome/Edge 安装 PWA 后体验良好；Android Chrome 上能力受限，**以原生 APK 为主路径**。
- **iOS（Safari / PWA 不支持 Share Target 与 File Handling API）**：
  - **立即可用（P1）**：提供一份「保存到 HTML Vault」**iOS 快捷指令**（出现在系统共享表单，接收文件/网页/文本），小 HTML 通过 `htmlvault://import` 拉起或引导写入本地目录再导入。
  - **后续原生路线（P2）**：Capacitor iOS 工程声明 `CFBundleDocumentTypes`（`public.html`、`public.xhtml`、`com.apple.webarchive`）并设 `LSSupportsOpeningDocumentsInPlace = NO`（由 iOS 自动拷贝进 `Inbox/`）+ **Share Extension**（App Group 共享容器），复用同一套 JS 层与 `IncomingHtmlPayload` 契约。

### 4.2 Android APK 构建方案（本地 Gradle + GitHub Actions）

- **依赖对齐**：当前 `package.json` 已含 `@capacitor/core: ^6.2.0`，动工时补装同版本 `@capacitor/cli@^6.2.0`、`@capacitor/android@^6.2.0`；环境固定 **Node 20 LTS + JDK 17**（Capacitor 6 / AGP 8.2+ 要求）。
- **推荐 SDK 配置**（`android/variables.gradle`）：`minSdkVersion = 24`（Android 7.0，覆盖绝大多数设备，若放弃 Android 7 可升 26 以改用 `pathAdvancedPattern`）、`compileSdkVersion = 34`、`targetSdkVersion = 34`。
- **`capacitor.config.ts` 关键项**：`appId: 'com.htmlvault.app'`、`appName: 'HTML Vault'`、`webDir: 'dist'`、`server: { androidScheme: 'https' }`、`android: { allowMixedContent: false }`。
- **本地构建命令（Windows PowerShell）**：
  ```powershell
  npm install
  npm run build
  npx cap add android           # 首次初始化；随后合入 Manifest 与 3 个 Kotlin 文件
  npm run cap:sync
  cd android; .\gradlew.bat assembleDebug    # Debug APK: android/app/build/outputs/apk/debug/app-debug.apk
  ```
- **签名与 CI 自动打包（`.github/workflows/android-apk.yml` 规划）**：
  - **触发**：`workflow_dispatch` + `main` 分支变更 + `v*` Tag。
  - **步骤**：`checkout@v4` → `setup-node@v4`（Node 20）→ `setup-java@v4`（Temurin 17）→ `setup-gradle@v3`（缓存）→ `npm ci` → `npm run typecheck` / `npm test` / `npm run build` → `npx cap sync android` → 若存在 Secrets（`ANDROID_KEYSTORE_BASE64`、`KEYSTORE_PASSWORD`、`KEY_ALIAS`、`KEY_PASSWORD`）则解码签名并跑 `assembleRelease`，否则跑 `assembleDebug` → `upload-artifact@v4` 上传 APK；打 `v*` Tag 时附带发布 GitHub Release。
  - **安全红线**：Keystore 严禁提交仓库；切换 Debug/Release 签名包需卸载重装（可给 debug 配置 `applicationIdSuffix ".debug"` 实现共存测试）。
