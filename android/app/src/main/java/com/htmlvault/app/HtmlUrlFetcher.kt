package com.htmlvault.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.util.Collections
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.GZIPInputStream
import java.util.zip.InflaterInputStream

/**
 * Fetches and extracts standalone HTML from shared web & AI links (Gemini share/Canvas,
 * Claude artifacts, ChatGPT, DeepSeek, Kimi, static web pages, etc.).
 *
 * Extraction layers:
 * 1) Fast HTTP GET (per-hop cookies, gzip, UTF-8 -> meta -> GB18030 decoding) for direct/static HTML.
 * 2) Recursive JSON-in-JSON HTML extractor for SSR/AF_initDataCallback payloads (e.g. Gemini Canvas).
 * 3) Hardened offscreen Android WebView with:
 *    - Document-start hook across ALL frames (XHR/fetch batchexecute, postMessage, MessagePort,
 *      iframe.srcdoc, Blob, and cross-origin artifact subframes via WebViewCompat.addWebMessageListener).
 *    - Auto-dismissal of Gemini's "此应用是由其他用户创建的 / This app was created by another user"
 *      interstitial dialog ("继续" / "Continue") so the real HTML app actually mounts.
 *    - Explicit guard rejecting Gemini/AI warning dialogs or empty SPA shells from being saved.
 */
object HtmlUrlFetcher {

    data class FetchResult(
        val html: String,
        val title: String?,
        val finalUrl: String,
        val sourceKind: String
    )

    private data class HttpResponseData(
        val finalUrl: String,
        val statusCode: Int,
        val contentType: String,
        val body: String
    )

    private const val TAG = "HtmlUrlFetcher"
    private const val HTTP_CONNECT_TIMEOUT_MS = 8_000
    private const val HTTP_READ_TIMEOUT_MS = 10_000
    private const val WEBVIEW_TIMEOUT_MS = 18_500L
    private const val POLL_INTERVAL_MS = 650L
    private const val MAX_REDIRECTS = 8
    private const val MAX_FETCH_BYTES = 15 * 1024 * 1024

    private const val MOBILE_CHROME_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

    private val netExecutor = Executors.newCachedThreadPool { r ->
        Thread(r, "hv-url-fetch").apply { isDaemon = true }
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val activeCancelHooks = CopyOnWriteArrayList<() -> Unit>()

    private val AI_DYNAMIC_HOSTS = listOf(
        "gemini.google.com",
        "g.co",
        "bard.google.com",
        "claude.ai",
        "claudeusercontent.com",
        "chatgpt.com",
        "chat.openai.com",
        "chat.deepseek.com",
        "kimi.moonshot.cn",
        "kimi.com",
        "doubao.com",
        "tongyi.aliyun.com",
        "qianwen.com",
        "yuanbao.tencent.com",
        "yiyan.baidu.com",
        "poe.com",
        "perplexity.ai",
        "codepen.io",
        "jsfiddle.net",
        "stackblitz.com",
        "codesandbox.io",
        "v0.dev",
        "bolt.new"
    )

    private val ARTIFACT_IFRAME_HOST_HINTS = listOf(
        "scf.usercontent.goog",
        "usercontent.goog",
        "claudeusercontent.com",
        "oaiusercontent.com",
        "cdpn.io",
        "csb.app",
        "stackblitz.io",
        "webcontainer.io"
    )

    private val RAW_DIRECT_HOSTS = listOf(
        "raw.githubusercontent.com",
        "gist.githubusercontent.com"
    )

    private val BLOCKED_BINARY_MIME_PREFIXES = listOf(
        "video/", "audio/", "font/"
    )

    private val BLOCKED_BINARY_MIMES = setOf(
        "application/pdf",
        "application/zip",
        "application/gzip",
        "application/x-rar-compressed",
        "application/x-7z-compressed",
        "application/vnd.android.package-archive",
        "application/octet-stream"
    )

    fun cancelAllActive() {
        val hooks = activeCancelHooks.toList()
        activeCancelHooks.clear()
        for (hook in hooks) {
            try {
                hook()
            } catch (_: Exception) {
                // Ignore cleanup failure during teardown
            }
        }
    }

    fun fetchHtml(
        activity: Activity?,
        appContext: Context,
        rawUrl: String,
        onSuccess: (FetchResult) -> Unit,
        onError: (String) -> Unit
    ) {
        val cleanUrl = rawUrl.trim()
        val parsed = try {
            Uri.parse(cleanUrl)
        } catch (_: Exception) {
            onError("链接格式无效")
            return
        }
        val scheme = parsed.scheme?.lowercase()
        if (scheme != "http" && scheme != "https") {
            onError("仅支持 http / https 网页链接")
            return
        }

        val requestCancelled = AtomicBoolean(false)
        val stage1Done = AtomicBoolean(false)
        val stage1CancelHook: () -> Unit = {
            requestCancelled.set(true)
            if (stage1Done.compareAndSet(false, true)) {
                onError("已取消链接导入")
            }
        }
        activeCancelHooks.add(stage1CancelHook)

        netExecutor.execute {
            if (requestCancelled.get()) {
                activeCancelHooks.remove(stage1CancelHook)
                return@execute
            }

            val httpResp = try {
                fetchViaHttpWithFallback(cleanUrl, useWebViewCookies = false, referer = null)
            } catch (e: Exception) {
                Log.w(TAG, "HTTP stage failed for $cleanUrl: ${e.message}")
                null
            }

            if (requestCancelled.get()) {
                activeCancelHooks.remove(stage1CancelHook)
                return@execute
            }

            if (httpResp != null && httpResp.statusCode in 200..299) {
                val mime = httpResp.contentType.substringBefore(';').trim().lowercase()
                val isSvg = mime == "image/svg+xml" || httpResp.finalUrl.lowercase().substringBefore('?').endsWith(".svg")
                if (!isSvg && (mime.startsWith("image/") || BLOCKED_BINARY_MIME_PREFIXES.any { mime.startsWith(it) } || mime in BLOCKED_BINARY_MIMES)) {
                    activeCancelHooks.remove(stage1CancelHook)
                    if (stage1Done.compareAndSet(false, true)) {
                        onError("该链接指向非 HTML 文件（$mime），无法作为网页导入")
                    }
                    return@execute
                }

                // Direct static HTML / SVG / raw file: return fast without WebView overhead
                if (!needsWebViewRendering(httpResp.finalUrl, mime, httpResp.body)) {
                    val prepared = if (isSvg) {
                        httpResp.body
                    } else {
                        ensureBaseHref(httpResp.body, httpResp.finalUrl)
                    }
                    val title = extractHtmlTitle(prepared)
                    activeCancelHooks.remove(stage1CancelHook)
                    if (stage1Done.compareAndSet(false, true)) {
                        onSuccess(
                            FetchResult(
                                html = prepared,
                                title = title,
                                finalUrl = httpResp.finalUrl,
                                sourceKind = "http-static"
                            )
                        )
                    }
                    return@execute
                }
            }

            // Fast path for Gemini / AI SSR pages whose raw Canvas HTML is embedded cleanly in JSON
            val embeddedFallback = httpResp
                ?.takeIf { it.statusCode in 200..299 }
                ?.body
                ?.let { extractEmbeddedHtmlFromRawPage(it) }

            val startUrl = httpResp?.finalUrl ?: cleanUrl
            val isAiUrl = isAiOrDynamicHost(Uri.parse(startUrl).host ?: "")

            if (!embeddedFallback.isNullOrBlank() && isAiUrl && isCleanUserHtmlDocument(embeddedFallback)) {
                activeCancelHooks.remove(stage1CancelHook)
                if (stage1Done.compareAndSet(false, true)) {
                    onSuccess(
                        FetchResult(
                            html = embeddedFallback,
                            title = extractHtmlTitle(embeddedFallback),
                            finalUrl = startUrl,
                            sourceKind = "embedded-json-fast"
                        )
                    )
                }
                return@execute
            }

            // Hand off cancellation ownership to Stage 2 WebView extractor
            activeCancelHooks.remove(stage1CancelHook)
            if (requestCancelled.get() || !stage1Done.compareAndSet(false, true)) {
                return@execute
            }

            extractViaOffscreenWebView(
                activity = activity,
                appContext = appContext,
                targetUrl = startUrl,
                httpFallback = httpResp?.takeIf { it.statusCode in 200..299 },
                embeddedFallbackHtml = embeddedFallback,
                requestCancelled = requestCancelled,
                onSuccess = onSuccess,
                onError = onError
            )
        }
    }

    private fun fetchViaHttpWithFallback(
        url: String,
        useWebViewCookies: Boolean,
        referer: String?
    ): HttpResponseData {
        return try {
            fetchViaHttp(url, useWebViewCookies, referer)
        } catch (e: Exception) {
            if (url.startsWith("http://", ignoreCase = true)) {
                val upgraded = "https://" + url.substring(7)
                fetchViaHttp(upgraded, useWebViewCookies, referer)
            } else {
                throw e
            }
        }
    }

    private fun fetchViaHttp(
        startUrl: String,
        useWebViewCookies: Boolean,
        referer: String?
    ): HttpResponseData {
        var currentUrl = startUrl
        var redirects = 0

        while (redirects <= MAX_REDIRECTS) {
            val hopCookie = if (useWebViewCookies) {
                try {
                    CookieManager.getInstance().getCookie(currentUrl)
                } catch (_: Exception) {
                    null
                }
            } else {
                null
            }

            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = HTTP_CONNECT_TIMEOUT_MS
                readTimeout = HTTP_READ_TIMEOUT_MS
                requestMethod = "GET"
                setRequestProperty("User-Agent", MOBILE_CHROME_UA)
                setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7")
                setRequestProperty("Accept-Encoding", "gzip, deflate")
                if (!hopCookie.isNullOrBlank()) {
                    setRequestProperty("Cookie", hopCookie)
                }
                if (!referer.isNullOrBlank() && redirects == 0) {
                    setRequestProperty("Referer", referer)
                }
            }

            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val location = conn.getHeaderField("Location")
                    if (!location.isNullOrBlank()) {
                        val resolved = URL(URL(currentUrl), location).toString()
                        val scheme = Uri.parse(resolved).scheme?.lowercase()
                        if (scheme == "http" || scheme == "https") {
                            currentUrl = resolved
                            redirects++
                            continue
                        }
                    }
                    throw Exception("链接重定向异常（HTTP $code）")
                }

                if (code < 200 || code >= 400) {
                    throw Exception("服务器返回状态码 $code")
                }

                val contentType = conn.contentType ?: "text/html; charset=utf-8"
                val rawStream: InputStream = conn.inputStream
                val decodedStream: InputStream = when (conn.contentEncoding?.lowercase()?.trim()) {
                    "gzip" -> GZIPInputStream(rawStream)
                    "deflate" -> InflaterInputStream(rawStream)
                    else -> rawStream
                }

                val bytes = decodedStream.use { readLimitedBytes(it, MAX_FETCH_BYTES) }
                val body = decodeHttpBytes(bytes, contentType)

                return HttpResponseData(
                    finalUrl = currentUrl,
                    statusCode = code,
                    contentType = contentType,
                    body = body
                )
            } finally {
                conn.disconnect()
            }
        }

        throw Exception("链接重定向次数过多")
    }

    private fun readLimitedBytes(input: InputStream, limit: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            total += n
            if (total > limit) {
                throw Exception("网页内容超过 15 MB 上限")
            }
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun decodeHttpBytes(bytes: ByteArray, contentType: String): String {
        val headerCharset = parseCharset(contentType)
        if (headerCharset != null) {
            return String(bytes, headerCharset)
        }
        try {
            val dec = Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
            return dec.decode(ByteBuffer.wrap(bytes)).toString()
        } catch (_: Exception) {
            // Non-UTF-8 stream: sniff <meta charset> or fall back to GB18030
        }
        val metaCharset = sniffMetaCharset(bytes)
        if (metaCharset != null) {
            return String(bytes, metaCharset)
        }
        return try {
            String(bytes, Charset.forName("GB18030"))
        } catch (_: Exception) {
            String(bytes, Charsets.UTF_8)
        }
    }

    private fun sniffMetaCharset(bytes: ByteArray): Charset? {
        val limit = minOf(bytes.size, 4096)
        val ascii = StringBuilder(limit)
        for (i in 0 until limit) {
            val b = bytes[i].toInt() and 0xFF
            ascii.append(if (b < 0x80) b.toChar() else ' ')
        }
        val head = ascii.toString()
        val match = Regex("<meta[^>]+charset\\s*=\\s*[\"']?\\s*([a-zA-Z0-9._-]+)", RegexOption.IGNORE_CASE)
            .find(head) ?: return null
        val label = match.groupValues[1].trim().lowercase()
        val normalized = when (label) {
            "gbk", "gb2312", "gb_2312", "cp936" -> "GB18030"
            "sjis", "shift-jis", "shift_jis" -> "Shift_JIS"
            else -> label
        }
        return try {
            Charset.forName(normalized)
        } catch (_: Exception) {
            null
        }
    }

    private fun parseCharset(contentType: String): Charset? {
        val match = Regex("charset\\s*=\\s*\"?([a-zA-Z0-9._-]+)\"?", RegexOption.IGNORE_CASE)
            .find(contentType) ?: return null
        val label = match.groupValues[1].trim()
        return try {
            Charset.forName(label)
        } catch (_: Exception) {
            null
        }
    }

    private fun needsWebViewRendering(url: String, mime: String, body: String): Boolean {
        val host = Uri.parse(url).host?.lowercase() ?: ""
        val path = Uri.parse(url).path?.lowercase() ?: ""

        if (mime == "image/svg+xml" || path.endsWith(".svg")) return false
        if (RAW_DIRECT_HOSTS.any { host == it || host.endsWith(".$it") }) return false
        if (isAiOrDynamicHost(host)) return true

        val trimmed = body.trim()
        if (trimmed.isEmpty()) return true
        if (!trimmed.contains("<script", ignoreCase = true)) return false

        val hasSpaMarker = trimmed.contains("AF_initDataCallback") ||
            trimmed.contains("<app-root", ignoreCase = true) ||
            trimmed.contains("id=\"__next\"", ignoreCase = true) ||
            trimmed.contains("id=\"root\"></div>", ignoreCase = true) ||
            trimmed.contains("id=\"app\"></div>", ignoreCase = true)
        if (hasSpaMarker && estimateVisibleTextLength(trimmed) < 260) return true

        return estimateVisibleTextLength(trimmed) < 120
    }

    private fun isAiOrDynamicHost(host: String): Boolean {
        val h = host.lowercase()
        return AI_DYNAMIC_HOSTS.any { h == it || h.endsWith(".$it") }
    }

    private fun estimateVisibleTextLength(html: String): Int {
        val sample = if (html.length > 80_000) html.substring(0, 80_000) else html
        val bodyIdx = sample.indexOf("<body", ignoreCase = true)
        val region = if (bodyIdx >= 0) sample.substring(bodyIdx) else sample
        val stripped = region
            .replace(Regex("<script\\b[\\s\\S]*?</script>", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("<style\\b[\\s\\S]*?</style>", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("<[^>]+>"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        return stripped.length
    }

    /**
     * Ensures extracted HTML is genuine user content and NOT Gemini's own outer Angular shell
     * or interstitial warning dialog ("此应用是由其他用户创建的" / "This app was created by another user").
     */
    private fun isCleanUserHtmlDocument(html: String): Boolean {
        if (html.length < 100) return false
        if (isGeminiWarningOrShell(html)) return false
        val lower = html.lowercase()
        return lower.contains("<!doctype html") ||
            (lower.contains("<html") && lower.contains("</html>")) ||
            (lower.contains("<svg") && lower.contains("</svg>"))
    }

    private fun isGeminiWarningOrShell(html: String): Boolean {
        return html.contains("此应用是由其他用户创建的") ||
            html.contains("This app was created by another user", ignoreCase = true) ||
            html.contains("应用可能不安全") ||
            html.contains("Apps may not be safe", ignoreCase = true) ||
            html.contains("AF_initDataCallback") ||
            html.contains("WIZ_global_data")
    }

    private fun isSubstantialArtifactHtml(html: String): Boolean {
        if (!looksLikeUsableHtml(html)) return false
        if (isGeminiWarningOrShell(html)) return false
        val lower = html.lowercase()
        if (lower.contains("<svg") || lower.contains("<canvas") || lower.contains("<table")) {
            return true
        }
        val visibleLen = estimateVisibleTextLength(html)
        if (visibleLen >= 60) return true
        val looksLikeBootstrap = lower.contains("addeventlistener") &&
            lower.contains("message") &&
            visibleLen < 30 &&
            html.length < 12_000
        return !looksLikeBootstrap && html.length >= 260
    }

    /**
     * Extracts an embedded standalone HTML document from raw SSR / AF_initDataCallback / batchexecute
     * responses by parsing the enclosing JSON string literal via JSONTokener (zero corruption of
     * legitimate JS escapes like '\n', '\d', '\s' inside the HTML document).
     */
    private fun extractEmbeddedHtmlFromRawPage(rawBody: String): String? {
        if (rawBody.length < 200) return null
        var best: String? = null

        val markerRegex = Regex(
            "(?:\\\\*u003c|<)!doctype\\s+html\\b",
            RegexOption.IGNORE_CASE
        )

        var hits = 0
        for (match in markerRegex.findAll(rawBody)) {
            if (hits >= 16) break
            val pos = match.range.first
            // Skip the page's own leading <!DOCTYPE html>
            if (pos < 32) continue
            hits++

            val openQuote = findEnclosingJsonStringStart(rawBody, pos) ?: continue
            val closeQuote = findJsonStringEnd(rawBody, openQuote)
            if (closeQuote <= pos || closeQuote - openQuote > 4 * 1024 * 1024) continue

            val literal = rawBody.substring(openQuote, closeQuote + 1)
            val decoded = try {
                JSONTokener(literal).nextValue() as? String
            } catch (_: Exception) {
                null
            } ?: continue

            val candidate = unwrapJsonEmbeddedHtml(decoded, depth = 0) ?: continue
            if (isCleanUserHtmlDocument(candidate) && candidate.length > (best?.length ?: 120)) {
                best = candidate
            }
        }
        return best
    }

    /**
     * Walks backwards from a <!doctype html> occurrence to locate the unescaped opening `"` of its
     * enclosing JSON string literal (up to 4KB back for wrappers like `["<!doctype...` or markdown fences).
     */
    private fun findEnclosingJsonStringStart(src: String, pos: Int): Int? {
        val minIdx = maxOf(0, pos - 4096)
        var i = pos - 1
        while (i >= minIdx) {
            if (src[i] == '"') {
                var backslashes = 0
                var k = i - 1
                while (k >= 0 && src[k] == '\\') {
                    backslashes++
                    k--
                }
                if (backslashes % 2 == 0) {
                    return i
                }
            }
            i--
        }
        return null
    }

    private fun findJsonStringEnd(src: String, openQuoteIdx: Int): Int {
        var i = openQuoteIdx + 1
        var escaped = false
        while (i < src.length) {
            val ch = src[i]
            if (escaped) {
                escaped = false
            } else if (ch == '\\') {
                escaped = true
            } else if (ch == '"') {
                return i
            }
            i++
        }
        return -1
    }

    /**
     * Recursively unwraps JSON-in-JSON strings (e.g. Gemini AF_initDataCallback / wrb.fr) and
     * Markdown ```html fences strictly via JSONTokener — never corrupting valid JS escapes.
     */
    private fun unwrapJsonEmbeddedHtml(value: Any?, depth: Int): String? {
        if (depth > 8 || value == null) return null
        when (value) {
            is String -> {
                val trimmed = value.trim()
                if (trimmed.length < 100) return null
                val lower = trimmed.lowercase()
                if ((lower.startsWith("<!doctype html") || lower.startsWith("<html")) && lower.contains("</html>")) {
                    return trimmed
                }
                val fencedMatch = Regex("```(?:html|htm|xhtml|svg)?\\s*\\r?\\n([\\s\\S]*?)```", RegexOption.IGNORE_CASE)
                    .find(trimmed)
                if (fencedMatch != null) {
                    val inner = fencedMatch.groupValues[1].trim()
                    val innerLow = inner.lowercase()
                    if ((innerLow.startsWith("<!doctype html") || innerLow.startsWith("<html")) && innerLow.contains("</html>")) {
                        return inner
                    }
                }
                if ((trimmed.startsWith("[") || trimmed.startsWith("{") || trimmed.startsWith("\"")) &&
                    trimmed.length < 4 * 1024 * 1024 &&
                    (lower.contains("doctype html") || lower.contains("<html") || lower.contains("u003c"))
                ) {
                    val parsed = try {
                        JSONTokener(trimmed).nextValue()
                    } catch (_: Exception) {
                        null
                    }
                    if (parsed != null && parsed != value) {
                        return unwrapJsonEmbeddedHtml(parsed, depth + 1)
                    }
                }
                return null
            }

            is JSONArray -> {
                var best: String? = null
                val limit = minOf(value.length(), 80)
                for (i in 0 until limit) {
                    val found = unwrapJsonEmbeddedHtml(value.opt(i), depth + 1)
                    if (found != null && found.length > (best?.length ?: 0)) {
                        best = found
                    }
                }
                return best
            }

            is JSONObject -> {
                var best: String? = null
                val keys = value.keys()
                var count = 0
                while (keys.hasNext() && count < 40) {
                    count++
                    val found = unwrapJsonEmbeddedHtml(value.opt(keys.next()), depth + 1)
                    if (found != null && found.length > (best?.length ?: 0)) {
                        best = found
                    }
                }
                return best
            }

            else -> return null
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun extractViaOffscreenWebView(
        activity: Activity?,
        appContext: Context,
        targetUrl: String,
        httpFallback: HttpResponseData?,
        embeddedFallbackHtml: String?,
        requestCancelled: AtomicBoolean,
        onSuccess: (FetchResult) -> Unit,
        onError: (String) -> Unit
    ) {
        val finished = AtomicBoolean(false)
        val fallbackStarted = AtomicBoolean(false)
        val observedArtifactFrames = Collections.synchronizedList(ArrayList<String>())
        val attemptedIframeUrls = Collections.synchronizedSet(HashSet<String>())
        val latestSnapshot = AtomicReference<FetchResult?>(null)
        val capturedByHook = AtomicReference<FetchResult?>(null)
        val currentLoadedUrl = AtomicReference(targetUrl)

        mainHandler.post {
            if (requestCancelled.get()) {
                if (finished.compareAndSet(false, true)) {
                    onError("已取消链接导入")
                }
                return@post
            }
            var webView: WebView? = null
            var attachedParent: ViewGroup? = null
            var pollRunnable: Runnable? = null
            var kickPollRunnable: Runnable? = null
            var timeoutRunnable: Runnable? = null
            var cancelHook: (() -> Unit)? = null

            fun cleanupOnUi() {
                pollRunnable?.let { mainHandler.removeCallbacks(it) }
                kickPollRunnable?.let { mainHandler.removeCallbacks(it) }
                timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
                cancelHook?.let { activeCancelHooks.remove(it) }
                val wv = webView ?: return
                webView = null
                try {
                    wv.stopLoading()
                    wv.webViewClient = WebViewClient()
                    attachedParent?.removeView(wv)
                    attachedParent = null
                    wv.destroy()
                } catch (e: Exception) {
                    Log.w(TAG, "WebView cleanup warning: ${e.message}")
                }
            }

            fun finishWithSuccess(result: FetchResult) {
                if (!finished.compareAndSet(false, true)) return
                mainHandler.post { cleanupOnUi() }
                onSuccess(result)
            }

            fun finishWithError(message: String) {
                if (!finished.compareAndSet(false, true)) return
                mainHandler.post { cleanupOnUi() }
                onError(message)
            }

            val hook = {
                finishWithError("已取消链接导入")
            }
            cancelHook = hook
            activeCancelHooks.add(hook)

            fun tryResolveWithFallbacks(loginWallDetected: Boolean) {
                if (finished.get() || !fallbackStarted.compareAndSet(false, true)) return
                val hookBest = capturedByHook.get()
                if (hookBest != null && isCleanUserHtmlDocument(hookBest.html)) {
                    finishWithSuccess(hookBest)
                    return
                }

                val iframeCandidates = synchronized(observedArtifactFrames) {
                    observedArtifactFrames.toList().reversed()
                }
                val referer = currentLoadedUrl.get()
                val isAiHost = isAiOrDynamicHost(Uri.parse(referer).host ?: "")

                netExecutor.execute {
                    if (finished.get()) return@execute

                    for (iframeCandidate in iframeCandidates) {
                        if (finished.get()) return@execute
                        if (!attemptedIframeUrls.add(iframeCandidate)) continue
                        try {
                            val sub = fetchViaHttpWithFallback(iframeCandidate, useWebViewCookies = true, referer = referer)
                            if (isSubstantialArtifactHtml(sub.body)) {
                                finishWithSuccess(
                                    FetchResult(
                                        html = ensureBaseHref(sub.body, sub.finalUrl),
                                        title = extractHtmlTitle(sub.body),
                                        finalUrl = referer,
                                        sourceKind = "artifact-iframe"
                                    )
                                )
                                return@execute
                            }
                        } catch (e: Exception) {
                            Log.w(TAG, "Artifact iframe fetch failed ($iframeCandidate): ${e.message}")
                        }
                    }

                    if (!embeddedFallbackHtml.isNullOrBlank() && isCleanUserHtmlDocument(embeddedFallbackHtml)) {
                        finishWithSuccess(
                            FetchResult(
                                html = embeddedFallbackHtml,
                                title = extractHtmlTitle(embeddedFallbackHtml),
                                finalUrl = referer,
                                sourceKind = "embedded-json"
                            )
                        )
                        return@execute
                    }

                    if (loginWallDetected) {
                        finishWithError("该链接需要登录才能访问。请在原应用开启「公开分享」再试，或直接复制 HTML 代码粘贴导入。")
                        return@execute
                    }

                    val snap = latestSnapshot.get()
                    if (snap != null && looksLikeUsableHtml(snap.html) && !isGeminiWarningOrShell(snap.html)) {
                        finishWithSuccess(snap)
                        return@execute
                    }

                    if (!isAiHost && httpFallback != null && looksLikeUsableHtml(httpFallback.body)) {
                        val prepared = ensureBaseHref(httpFallback.body, httpFallback.finalUrl)
                        finishWithSuccess(
                            FetchResult(
                                html = prepared,
                                title = extractHtmlTitle(prepared),
                                finalUrl = httpFallback.finalUrl,
                                sourceKind = "http-fallback"
                            )
                        )
                        return@execute
                    }

                    finishWithError("未能从该分享链接中提取到 HTML（页面可能受安全提示、登录或网络限制）。可尝试复制 HTML 代码后一键粘贴导入。")
                }
            }

            try {
                val safeActivity = activity?.takeIf { !it.isFinishing && !it.isDestroyed }
                val wv = WebView(safeActivity ?: appContext)
                webView = wv

                wv.visibility = View.INVISIBLE
                wv.alpha = 0f
                wv.isFocusable = false
                wv.isClickable = false
                wv.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO

                wv.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    @Suppress("DEPRECATION")
                    databaseEnabled = true
                    allowFileAccess = false
                    allowContentAccess = false
                    @Suppress("DEPRECATION")
                    allowFileAccessFromFileURLs = false
                    @Suppress("DEPRECATION")
                    allowUniversalAccessFromFileURLs = false
                    setGeolocationEnabled(false)
                    blockNetworkImage = true
                    mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    useWideViewPort = true
                    loadWithOverviewMode = true
                    val defaultUa = userAgentString ?: MOBILE_CHROME_UA
                    userAgentString = defaultUa
                        .replace("; wv", "")
                        .replace("Version/4.0 ", "")
                }

                try {
                    val cm = CookieManager.getInstance()
                    cm.setAcceptCookie(true)
                    cm.setAcceptThirdPartyCookies(wv, true)
                } catch (_: Exception) {
                    // Best-effort cookie configuration
                }

                // Inject document-start capture hook across ALL frames (main + cross-origin artifact subframes)
                if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
                    WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                ) {
                    try {
                        WebViewCompat.addWebMessageListener(
                            wv,
                            "__hvNative",
                            setOf("*")
                        ) { _, message, sourceOrigin, isMainFrame, _ ->
                            if (finished.get()) return@addWebMessageListener
                            val data = message.data ?: return@addWebMessageListener
                            try {
                                val obj = JSONObject(data)
                                val kind = obj.optString("kind")
                                val html = obj.optString("html")
                                val title = obj.optString("title").takeIf { it.isNotBlank() }
                                if (html.isNotBlank() && isCleanUserHtmlDocument(html)) {
                                    // For subframe DOM captures, require substantial artifact content (avoid saving spinner shells)
                                    if (kind == "subframe-doc" && !isSubstantialArtifactHtml(html)) {
                                        return@addWebMessageListener
                                    }
                                    val result = FetchResult(
                                        html = if (!isMainFrame && sourceOrigin.scheme?.startsWith("http") == true) {
                                            ensureBaseHref(html, sourceOrigin.toString())
                                        } else {
                                            html
                                        },
                                        title = extractHtmlTitle(html) ?: title,
                                        finalUrl = currentLoadedUrl.get(),
                                        sourceKind = "hook-$kind"
                                    )
                                    val prev = capturedByHook.get()
                                    if (prev == null || result.html.length > prev.html.length) {
                                        capturedByHook.set(result)
                                    }
                                    // Finish immediately for high-confidence raw HTML source captures;
                                    // keep subframe-doc in capturedByHook so raw postMessage/XHR/srcdoc wins if it arrives.
                                    if (kind == "srcdoc" || kind == "postmessage" || kind == "xhr" || kind == "blob") {
                                        finishWithSuccess(result)
                                    }
                                }
                            } catch (_: Exception) {
                                // Ignore malformed hook message
                            }
                        }
                        WebViewCompat.addDocumentStartJavaScript(wv, DOCUMENT_START_HOOK_JS, setOf("*"))
                    } catch (e: Exception) {
                        Log.w(TAG, "Document-start hook unavailable: ${e.message}")
                    }
                }

                val decor = safeActivity?.window?.decorView as? ViewGroup
                if (decor != null) {
                    val lp = FrameLayout.LayoutParams(1080, 1920)
                    decor.addView(wv, lp)
                    attachedParent = decor
                } else {
                    wv.measure(
                        View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY)
                    )
                    wv.layout(0, 0, 1080, 1920)
                }

                val startedAt = System.currentTimeMillis()
                var pollStarted = false
                var snapshotStableTicks = 0
                var lastSnapshotLen = 0

                val probeTask = object : Runnable {
                    override fun run() {
                        val selfTask = this
                        if (finished.get() || webView == null) return

                        val hookBest = capturedByHook.get()
                        val elapsedMs = System.currentTimeMillis() - startedAt
                        if (hookBest != null && isCleanUserHtmlDocument(hookBest.html)) {
                            // If captured from subframe-doc, give raw postMessage/XHR 2.5s to supersede; otherwise finish now
                            if (hookBest.sourceKind != "hook-subframe-doc" || elapsedMs >= 4_500L) {
                                finishWithSuccess(hookBest)
                                return
                            }
                        }

                        val skipJson = synchronized(attemptedIframeUrls) {
                            JSONArray(attemptedIframeUrls.toList()).toString()
                        }
                        val js = "window.__hvSkipUrls = $skipJson; window.__hvElapsedMs = $elapsedMs;\n$DOM_EXTRACTION_JS"
                        wv.evaluateJavascript(js) { rawJson ->
                            if (finished.get()) return@evaluateJavascript
                            try {
                                val parsedStr = JSONTokener(rawJson ?: "null").nextValue() as? String
                                if (parsedStr.isNullOrBlank()) {
                                    mainHandler.postDelayed(selfTask, POLL_INTERVAL_MS)
                                    return@evaluateJavascript
                                }
                                val obj = JSONObject(parsedStr)
                                val status = obj.optString("status")
                                val pageTitle = obj.optString("title").takeIf { it.isNotBlank() }
                                val finalUrl = obj.optString("finalUrl").takeIf { it.isNotBlank() }
                                    ?: currentLoadedUrl.get()
                                currentLoadedUrl.set(finalUrl)

                                when (status) {
                                    "hook-html", "srcdoc", "blob-html", "same-origin-iframe", "code-html" -> {
                                        val extracted = obj.optString("html")
                                        if (extracted.isNotBlank() && !isGeminiWarningOrShell(extracted)) {
                                            finishWithSuccess(
                                                FetchResult(
                                                    html = extracted,
                                                    title = extractHtmlTitle(extracted) ?: pageTitle,
                                                    finalUrl = finalUrl,
                                                    sourceKind = status
                                                )
                                            )
                                            return@evaluateJavascript
                                        }
                                    }

                                    "data-url" -> {
                                        val dataUrl = obj.optString("dataUrl")
                                        if (dataUrl.isNotBlank()) {
                                            finishWithSuccess(
                                                FetchResult(
                                                    html = dataUrl,
                                                    title = pageTitle,
                                                    finalUrl = finalUrl,
                                                    sourceKind = "data-url"
                                                )
                                            )
                                            return@evaluateJavascript
                                        }
                                    }

                                    "iframe-url" -> {
                                        val iframeUrl = obj.optString("iframeUrl")
                                        if ((iframeUrl.startsWith("http://") || iframeUrl.startsWith("https://")) &&
                                            attemptedIframeUrls.add(iframeUrl)
                                        ) {
                                            observedArtifactFrames.add(iframeUrl)
                                            netExecutor.execute {
                                                if (finished.get()) return@execute
                                                try {
                                                    val sub = fetchViaHttpWithFallback(
                                                        iframeUrl,
                                                        useWebViewCookies = true,
                                                        referer = finalUrl
                                                    )
                                                    if (isSubstantialArtifactHtml(sub.body)) {
                                                        finishWithSuccess(
                                                            FetchResult(
                                                                html = ensureBaseHref(sub.body, sub.finalUrl),
                                                                title = extractHtmlTitle(sub.body) ?: pageTitle,
                                                                finalUrl = finalUrl,
                                                                sourceKind = "iframe-url"
                                                            )
                                                        )
                                                        return@execute
                                                    }
                                                } catch (e: Exception) {
                                                    Log.w(TAG, "Iframe URL fetch failed: ${e.message}")
                                                }
                                                if (!finished.get()) {
                                                    mainHandler.postDelayed(selfTask, POLL_INTERVAL_MS)
                                                }
                                            }
                                            return@evaluateJavascript
                                        }
                                    }

                                    "login-wall" -> {
                                        tryResolveWithFallbacks(loginWallDetected = true)
                                        return@evaluateJavascript
                                    }

                                    "snapshot" -> {
                                        val html = obj.optString("html")
                                        val textLen = obj.optInt("textLen", 0)
                                        val isAiHost = obj.optBoolean("isAiHost", false)
                                        if (html.isNotBlank() && !isGeminiWarningOrShell(html)) {
                                            latestSnapshot.set(
                                                FetchResult(
                                                    html = ensureBaseHref(html, finalUrl),
                                                    title = pageTitle ?: extractHtmlTitle(html),
                                                    finalUrl = finalUrl,
                                                    sourceKind = "dom-snapshot"
                                                )
                                            )
                                        }
                                        // On AI hosts (like Gemini), never finish early with a generic SPA shell snapshot;
                                        // keep polling until the real artifact iframe/code/hook fires or timeout.
                                        if (!isAiHost) {
                                            if (textLen >= 160 && kotlin.math.abs(textLen - lastSnapshotLen) < 30) {
                                                snapshotStableTicks++
                                            } else {
                                                snapshotStableTicks = 0
                                                lastSnapshotLen = textLen
                                            }
                                            val elapsed = System.currentTimeMillis() - startedAt
                                            if (snapshotStableTicks >= 2 && elapsed >= 1_200L) {
                                                val snap = latestSnapshot.get()
                                                if (snap != null) {
                                                    finishWithSuccess(snap)
                                                    return@evaluateJavascript
                                                }
                                            }
                                        }
                                    }
                                }
                            } catch (e: Exception) {
                                Log.w(TAG, "DOM probe parse error: ${e.message}")
                            }
                            if (!finished.get()) {
                                mainHandler.postDelayed(selfTask, POLL_INTERVAL_MS)
                            }
                        }
                    }
                }
                pollRunnable = probeTask

                fun ensurePollingStarted(delayMs: Long) {
                    if (pollStarted || finished.get()) return
                    pollStarted = true
                    mainHandler.postDelayed(probeTask, delayMs)
                }

                wv.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): Boolean {
                        val scheme = request?.url?.scheme?.lowercase()
                        return scheme != "http" && scheme != "https"
                    }

                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): WebResourceResponse? {
                        if (request != null && !request.isForMainFrame) {
                            val reqUrl = request.url?.toString() ?: ""
                            val host = request.url?.host?.lowercase() ?: ""
                            val path = request.url?.path?.lowercase() ?: ""
                            val accept = request.requestHeaders?.entries
                                ?.firstOrNull { it.key.equals("Accept", ignoreCase = true) }
                                ?.value?.lowercase() ?: ""
                            val isImageOrMedia = accept.startsWith("image/") ||
                                (host.startsWith("lh") && host.endsWith("googleusercontent.com"))
                            val isStaticAsset = path.endsWith(".js") || path.endsWith(".css") ||
                                path.endsWith(".png") || path.endsWith(".jpg") || path.endsWith(".jpeg") ||
                                path.endsWith(".webp") || path.endsWith(".gif") ||
                                path.endsWith(".woff2") || path.endsWith(".ico")
                            if (!isImageOrMedia && !isStaticAsset &&
                                (reqUrl.startsWith("https://") || reqUrl.startsWith("http://")) &&
                                ARTIFACT_IFRAME_HOST_HINTS.any { host == it || host.endsWith(".$it") }
                            ) {
                                synchronized(observedArtifactFrames) {
                                    if (observedArtifactFrames.size < 6 && !observedArtifactFrames.contains(reqUrl)) {
                                        observedArtifactFrames.add(reqUrl)
                                    }
                                }
                            }
                        }
                        return super.shouldInterceptRequest(view, request)
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        super.onPageFinished(view, url)
                        if (!url.isNullOrBlank()) {
                            currentLoadedUrl.set(url)
                        }
                        ensurePollingStarted(600L)
                    }

                    override fun onRenderProcessGone(
                        view: WebView?,
                        detail: RenderProcessGoneDetail?
                    ): Boolean {
                        val crashed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            detail?.didCrash() == true
                        } else {
                            true
                        }
                        Log.w(TAG, "Offscreen WebView renderer gone (didCrash=$crashed)")
                        tryResolveWithFallbacks(loginWallDetected = false)
                        return true
                    }
                }

                val deadlineTask = Runnable {
                    tryResolveWithFallbacks(loginWallDetected = false)
                }
                timeoutRunnable = deadlineTask
                mainHandler.postDelayed(deadlineTask, WEBVIEW_TIMEOUT_MS)

                val kickTask = Runnable { ensurePollingStarted(0L) }
                kickPollRunnable = kickTask
                mainHandler.postDelayed(kickTask, 2_800L)

                wv.loadUrl(targetUrl)
            } catch (e: Exception) {
                Log.e(TAG, "Failed initializing offscreen WebView: ${e.message}")
                tryResolveWithFallbacks(loginWallDetected = false)
            }
        }
    }

    private fun looksLikeUsableHtml(text: String): Boolean {
        val sample = text.trimStart().take(4096).lowercase()
        return sample.contains("<!doctype html") ||
            sample.contains("<html") ||
            sample.contains("<body") ||
            sample.contains("<svg") ||
            sample.contains("<div")
    }

    private fun extractHtmlTitle(html: String): String? {
        val sample = if (html.length > 32_000) html.substring(0, 32_000) else html
        val match = Regex("<title\\b[^>]*>([\\s\\S]*?)</title>", RegexOption.IGNORE_CASE).find(sample)
        val raw = match?.groupValues?.getOrNull(1)?.replace(Regex("<[^>]+>"), "")?.trim()
        return raw?.replace(Regex("\\s+"), " ")?.takeIf { it.isNotBlank() }?.take(120)
    }

    private fun ensureBaseHref(html: String, baseUrl: String): String {
        val headEnd = findRealHeadTagEnd(html) ?: return html
        val afterHeadSample = html.substring(headEnd, minOf(html.length, headEnd + 6144))
        if (Regex("<base\\b", RegexOption.IGNORE_CASE).containsMatchIn(afterHeadSample)) {
            return html
        }
        val safeHref = baseUrl
            .replace("&", "&amp;")
            .replace("\"", "&quot;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        return html.substring(0, headEnd) + "\n<base href=\"$safeHref\" />" + html.substring(headEnd)
    }

    private fun findRealHeadTagEnd(html: String): Int? {
        var i = 0
        val len = html.length
        while (i < len) {
            val lt = html.indexOf('<', i)
            if (lt < 0) return null
            if (html.regionMatches(lt, "<!--", 0, 4)) {
                val end = html.indexOf("-->", lt + 4)
                i = if (end < 0) len else end + 3
                continue
            }
            if (html.regionMatches(lt, "<script", 0, 7, ignoreCase = true)) {
                val end = html.indexOf("</script", lt + 7, ignoreCase = true)
                i = if (end < 0) len else end + 9
                continue
            }
            if (html.regionMatches(lt, "<style", 0, 6, ignoreCase = true)) {
                val end = html.indexOf("</style", lt + 6, ignoreCase = true)
                i = if (end < 0) len else end + 8
                continue
            }
            if (html.regionMatches(lt, "<head", 0, 5, ignoreCase = true)) {
                val nextCh = if (lt + 5 < len) html[lt + 5] else '>'
                if (nextCh == '>' || nextCh.isWhitespace() || nextCh == '/') {
                    val gt = html.indexOf('>', lt + 5)
                    return if (gt < 0) null else gt + 1
                }
            }
            i = lt + 1
        }
        return null
    }

    /**
     * Injected BEFORE any page script runs (in BOTH the main frame AND cross-origin artifact subframes)
     * via WebViewCompat.addDocumentStartJavaScript.
     * Captures standalone HTML documents passed via XHR/fetch (Gemini batchexecute), postMessage /
     * MessagePort, iframe.srcdoc, Blob URLs, or rendered directly inside *.usercontent.goog subframes.
     */
    private val DOCUMENT_START_HOOK_JS = """
        (function() {
          if (window.__hvHookInstalled) return;
          window.__hvHookInstalled = true;

          function isShell(s) {
            return s.indexOf('AF_initDataCallback') !== -1 ||
              s.indexOf('WIZ_global_data') !== -1 ||
              s.indexOf('此应用是由其他用户创建的') !== -1 ||
              s.indexOf('This app was created by another user') !== -1 ||
              s.indexOf('应用可能不安全') !== -1 ||
              s.indexOf('Apps may not be safe') !== -1;
          }

          function isStandaloneHtml(s) {
            if (typeof s !== 'string' || s.length < 120) return false;
            var t = s.trim();
            if (isShell(t)) return false;
            return (/^<!doctype\s+html\b/i.test(t) && /<\/html>/i.test(t)) ||
              (/^<html\b/i.test(t) && /<\/html>/i.test(t)) ||
              (/^<svg\b/i.test(t) && /<\/svg>\s*$/i.test(t));
          }

          function report(html, kind) {
            if (!isStandaloneHtml(html)) return;
            var trimmed = html.trim();
            if (!window.__hvCapturedHtml || trimmed.length > window.__hvCapturedHtml.length) {
              window.__hvCapturedHtml = trimmed;
            }
            try {
              if (window.__hvNative && typeof window.__hvNative.postMessage === 'function') {
                window.__hvNative.postMessage(JSON.stringify({
                  kind: kind,
                  html: trimmed,
                  title: String(document.title || '').trim()
                }));
              }
            } catch (_) {}
          }

          function unwrapFenced(str) {
            var m = /```(?:html|htm|xhtml|svg)?\s*\r?\n([\s\S]*?)```/i.exec(str);
            return m && m[1] ? m[1].trim() : null;
          }

          function scanValue(val, kind, depth) {
            if (depth > 16 || val == null) return;
            if (typeof val === 'string') {
              if (val.length < 120) return;
              if (isStandaloneHtml(val)) {
                report(val, kind);
                return;
              }
              var fenced = unwrapFenced(val);
              if (fenced && isStandaloneHtml(fenced)) {
                report(fenced, kind);
                return;
              }
              if ((val.charAt(0) === '[' || val.charAt(0) === '{' || val.charAt(0) === '"') &&
                  val.length < 4000000 &&
                  (/doctype\s+html|<html|u003c!doctype|u003chtml/i.test(val))) {
                try {
                  scanValue(JSON.parse(val), kind, depth + 1);
                } catch (_) {}
              }
              return;
            }
            if (Array.isArray(val)) {
              for (var i = 0; i < val.length && i < 80; i++) scanValue(val[i], kind, depth + 1);
              return;
            }
            if (typeof val === 'object') {
              var keys = Object.keys(val);
              for (var j = 0; j < keys.length && j < 40; j++) {
                try { scanValue(val[keys[j]], kind, depth + 1); } catch (_) {}
              }
            }
          }

          function scanRawNetworkText(text, kind) {
            if (typeof text !== 'string' || text.length < 160 || text.length > 6000000) return;
            if (!(/doctype\s+html|<html|u003c!doctype|u003chtml/i.test(text))) return;
            var cleaned = text.replace(/^\)\]\}'\s*/, '');
            var lines = cleaned.split(/\r?\n/);
            for (var i = 0; i < lines.length; i++) {
              var line = lines[i].trim();
              if (line.length < 120) continue;
              if (line.charAt(0) === '[' || line.charAt(0) === '{') {
                try { scanValue(JSON.parse(line), kind, 0); } catch (_) {}
              }
            }
          }

          // 1. Hook Window.prototype.postMessage & MessagePort.prototype.postMessage
          try {
            var origWinPost = Window.prototype.postMessage;
            Window.prototype.postMessage = function(msg) {
              try { scanValue(msg, 'postmessage', 0); } catch (_) {}
              return origWinPost.apply(this, arguments);
            };
          } catch (_) {}

          try {
            var origPortPost = MessagePort.prototype.postMessage;
            MessagePort.prototype.postMessage = function(msg) {
              try { scanValue(msg, 'postmessage', 0); } catch (_) {}
              return origPortPost.apply(this, arguments);
            };
          } catch (_) {}

          // 2. Hook iframe.srcdoc property setter
          try {
            var desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
            if (desc && desc.set) {
              Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
                configurable: true,
                get: desc.get,
                set: function(v) {
                  try { if (typeof v === 'string') report(v, 'srcdoc'); } catch (_) {}
                  return desc.set.call(this, v);
                }
              });
            }
          } catch (_) {}

          // 3. Hook XMLHttpRequest & fetch for Gemini batchexecute / API responses
          try {
            var origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.send = function() {
              this.addEventListener('load', function() {
                try {
                  if (typeof this.responseText === 'string') {
                    scanRawNetworkText(this.responseText, 'xhr');
                  }
                } catch (_) {}
              });
              return origSend.apply(this, arguments);
            };
          } catch (_) {}

          try {
            var origFetch = window.fetch;
            if (typeof origFetch === 'function') {
              window.fetch = function() {
                return origFetch.apply(this, arguments).then(function(resp) {
                  try {
                    var ct = (resp.headers && resp.headers.get('content-type')) || '';
                    if (/json|text|javascript/i.test(ct)) {
                      resp.clone().text().then(function(t) { scanRawNetworkText(t, 'xhr'); }).catch(function(){});
                    }
                  } catch (_) {}
                  return resp;
                });
              };
            }
          } catch (_) {}

          // 4. Hook URL.createObjectURL for text/html Blobs
          try {
            var origCreateUrl = URL.createObjectURL;
            URL.createObjectURL = function(obj) {
              try {
                if (obj instanceof Blob && obj.size >= 120 && obj.size < 4000000 &&
                    (!obj.type || /html|svg|xml/i.test(obj.type))) {
                  obj.text().then(function(t) { report(t, 'blob'); }).catch(function(){});
                }
              } catch (_) {}
              return origCreateUrl.apply(this, arguments);
            };
          } catch (_) {}

          // 5. Inside cross-origin artifact subframes (e.g. *.scf.usercontent.goog), capture rendered HTML or incoming postMessage
          try {
            var isSubframe = window !== window.top;
            var subHost = String(location.hostname || '').toLowerCase();
            var isArtifactHost = /(?:usercontent\.goog|claudeusercontent\.com|oaiusercontent\.com|cdpn\.io|csb\.app|webcontainer\.io)$/.test(subHost);
            if (isSubframe && isArtifactHost) {
              window.addEventListener('message', function(ev) {
                try { scanValue(ev.data, 'postmessage', 0); } catch (_) {}
              }, true);

              var checkSubframeDom = function() {
                try {
                  if (!document.documentElement || !document.body) return;
                  var bodyText = (document.body.innerText || '').trim();
                  var hasRichEl = !!document.querySelector('canvas,svg,table,button,input,h1,h2,p,section,main');
                  if (bodyText.length >= 40 || hasRichEl) {
                    var full = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
                    report(full, 'subframe-doc');
                  }
                } catch (_) {}
              };
              window.addEventListener('load', function() { setTimeout(checkSubframeDom, 700); });
              setTimeout(checkSubframeDom, 1800);
              setTimeout(checkSubframeDom, 3600);
            }
          } catch (_) {}
        })();
    """.trimIndent()

    /**
     * Runs inside the main frame of the offscreen WebView to:
     * 0) Return any HTML already captured by the document-start hook
     * 1) Auto-click Gemini's "此应用是由其他用户创建的 / Continue" warning modal (never snapshotting it!)
     * 2) Extract sandboxed HTML artifact iframes (srcdoc, blob:, data:text/html, visible same-origin, artifact src)
     * 3) Extract full HTML/SVG code blocks on AI share pages (and click "代码/Code" tab if needed after 5s)
     * 4) Snapshot rendered DOM for normal non-AI web pages
     */
    private val DOM_EXTRACTION_JS = """
        (function() {
          try {
            var href = String(location.href || '');
            var host = String(location.hostname || '').toLowerCase();
            var pathname = String(location.pathname || '');
            var title = String(document.title || '').trim();
            var skipUrls = Array.isArray(window.__hvSkipUrls) ? window.__hvSkipUrls : [];
            var elapsedMs = Number(window.__hvElapsedMs || 0);
            var aiHosts = [
              'gemini.google.com','g.co','bard.google.com','claude.ai','chatgpt.com',
              'chat.openai.com','chat.deepseek.com','kimi.moonshot.cn','kimi.com',
              'doubao.com','tongyi.aliyun.com','qianwen.com','yuanbao.tencent.com',
              'yiyan.baidu.com','poe.com','perplexity.ai','codepen.io','jsfiddle.net',
              'stackblitz.com','codesandbox.io','v0.dev','bolt.new'
            ];
            var isAiHost = aiHosts.some(function(h){ return host === h || host.endsWith('.' + h); });

            if (
              host === 'accounts.google.com' ||
              host === 'consent.google.com' ||
              (isAiHost && /^\/(?:ServiceLogin|signin|login)(?:\/|$)/i.test(pathname))
            ) {
              return JSON.stringify({ status: 'login-wall', finalUrl: href, title: title });
            }

            if (window.__hvCapturedHtml && typeof window.__hvCapturedHtml === 'string' && window.__hvCapturedHtml.length >= 120) {
              return JSON.stringify({ status: 'hook-html', html: window.__hvCapturedHtml, title: title, finalUrl: href });
            }

            if (window.__hvBlobHtml && typeof window.__hvBlobHtml === 'string' && window.__hvBlobHtml.length > 60) {
              return JSON.stringify({ status: 'blob-html', html: window.__hvBlobHtml, title: title, finalUrl: href });
            }

            function collectAll(root, selector, out) {
              if (!root || !root.querySelectorAll) return;
              var found = root.querySelectorAll(selector);
              for (var i = 0; i < found.length; i++) out.push(found[i]);
              var all = root.querySelectorAll('*');
              for (var j = 0; j < all.length; j++) {
                if (all[j].shadowRoot) collectAll(all[j].shadowRoot, selector, out);
              }
            }

            function clickEl(el) {
              try { el.focus(); } catch (_) {}
              try { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); } catch (_) {}
              try { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); } catch (_) {}
              try { el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true })); } catch (_) {}
              try { el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true })); } catch (_) {}
              try { el.click(); } catch (_) {}
            }

            // Detect & auto-dismiss Gemini / AI third-party app warning modal ("此应用是由其他用户创建的" -> "继续")
            // Only wait when an actionable visible continue button exists (throttled to avoid click loops / footer deadlocks).
            var bodyTextNow = (document.body && document.body.innerText) ? document.body.innerText : '';
            var hasInterstitial =
              bodyTextNow.indexOf('此应用是由其他用户创建的') !== -1 ||
              bodyTextNow.indexOf('This app was created by another user') !== -1 ||
              bodyTextNow.indexOf('应用可能不安全') !== -1 ||
              bodyTextNow.indexOf('Apps may not be safe') !== -1;

            if (hasInterstitial) {
              var btns = [];
              collectAll(document, 'button, [role="button"], a[role="button"]', btns);
              var continueRe = /^(?:继续|Continue|Proceed|打开应用|Open app|Run|运行|続行|계속|Continuer|Weiter)$/i;
              var continueBtn = null;
              for (var b = 0; b < btns.length; b++) {
                var el = btns[b];
                if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
                if (el.offsetWidth <= 0 || el.offsetHeight <= 0) continue;
                var txt = String(el.innerText || el.textContent || '').trim();
                var aria = String(el.getAttribute('aria-label') || '').trim();
                if (continueRe.test(txt) || continueRe.test(aria)) {
                  continueBtn = el;
                  break;
                }
              }
              if (continueBtn) {
                var nowTs = Date.now();
                var clickCount = Number(window.__hvContinueClicks || 0);
                var lastClickTs = Number(window.__hvLastContinueTs || 0);
                if (clickCount < 3 && (nowTs - lastClickTs) >= 2000) {
                  window.__hvContinueClicks = clickCount + 1;
                  window.__hvLastContinueTs = nowTs;
                  clickEl(continueBtn);
                }
                if (clickCount < 3 || (nowTs - lastClickTs) < 2500) {
                  return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
                }
              }
            }

            var iframes = [];
            collectAll(document, 'iframe', iframes);

            // Priority 1: iframe[srcdoc] containing HTML/SVG
            var bestSrcdoc = '';
            for (var i = 0; i < iframes.length; i++) {
              var sd = iframes[i].getAttribute('srcdoc') || '';
              if (sd.length > bestSrcdoc.length && (/<html|<!doctype|<body|<svg|<style|<script|<div/i.test(sd)) && sd.length >= 80) {
                bestSrcdoc = sd;
              }
            }
            if (bestSrcdoc) {
              return JSON.stringify({ status: 'srcdoc', html: bestSrcdoc, title: title, finalUrl: href });
            }

            // Priority 2: visible same-origin iframe or artifact iframe src / blob: / data:
            var artifactHints = ['scf.usercontent.goog','usercontent.goog','claudeusercontent.com','oaiusercontent.com','cdpn.io','csb.app','stackblitz','webcontainer','sandbox','artifact','preview','canvas'];
            window.__hvFailedBlobs = window.__hvFailedBlobs || {};
            window.__hvPendingBlobs = window.__hvPendingBlobs || {};
            for (var k = 0; k < iframes.length; k++) {
              var fr = iframes[k];
              var src = String(fr.getAttribute('src') || fr.src || '').trim();
              if (/^data:text\/html/i.test(src)) {
                return JSON.stringify({ status: 'data-url', dataUrl: src, title: title, finalUrl: href });
              }
              if (/^blob:/i.test(src) && !window.__hvFailedBlobs[src]) {
                if (!window.__hvPendingBlobs[src]) {
                  window.__hvPendingBlobs[src] = true;
                  (function(blobSrc) {
                    fetch(blobSrc).then(function(r){ return r.text(); }).then(function(t){
                      if (t && t.length > 60 && /<html|<!doctype|<body|<svg|<div/i.test(t)) {
                        window.__hvBlobHtml = t;
                      } else {
                        window.__hvFailedBlobs[blobSrc] = true;
                      }
                    }).catch(function(){
                      window.__hvFailedBlobs[blobSrc] = true;
                    });
                  })(src);
                }
                return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
              }
              try {
                if (fr.contentDocument && fr.contentDocument.documentElement && fr.offsetWidth >= 200 && fr.offsetHeight >= 120) {
                  var inner = fr.contentDocument.documentElement.outerHTML || '';
                  if (inner.length > 180) {
                    return JSON.stringify({ status: 'same-origin-iframe', html: '<!DOCTYPE html>\n' + inner, title: title, finalUrl: href });
                  }
                }
              } catch (_) {}
              if (/^https?:\/\//i.test(src) && skipUrls.indexOf(src) === -1) {
                var lowSrc = src.toLowerCase();
                var isArtifact = artifactHints.some(function(h){ return lowSrc.indexOf(h) !== -1; });
                if (isArtifact) {
                  return JSON.stringify({ status: 'iframe-url', iframeUrl: src, title: title, finalUrl: href });
                }
              }
            }

            // Priority 3: On AI share hosts, look for a rendered full HTML/SVG code block
            if (isAiHost) {
              var codeNodes = [];
              collectAll(document, 'pre code, code, pre, textarea', codeNodes);
              var bestCode = '';
              for (var c = 0; c < codeNodes.length; c++) {
                var txt = (codeNodes[c].value || codeNodes[c].textContent || '').trim();
                if (txt.length < 80 || txt.length <= bestCode.length) continue;
                var isFullHtml = /<!doctype\s+html\b/i.test(txt) || (/<html\b/i.test(txt) && /<\/html>/i.test(txt));
                var isFullSvg = /^<svg\b/i.test(txt) && /<\/svg>\s*$/i.test(txt);
                if (isFullHtml || isFullSvg) {
                  bestCode = txt;
                }
              }
              if (bestCode) {
                return JSON.stringify({ status: 'code-html', html: bestCode, title: title, finalUrl: href });
              }

              // If nothing captured after 5s on Gemini/AI share page, try clicking "代码 / Code" toggle tab once
              if (elapsedMs >= 5000 && !window.__hvClickedCodeTab) {
                window.__hvClickedCodeTab = true;
                var tabBtns = [];
                collectAll(document, 'button, [role="tab"], [role="button"]', tabBtns);
                var codeTabRe = /^(?:代码|查看代码|源码|Code|View code|Source)$/i;
                for (var t = 0; t < tabBtns.length; t++) {
                  var label = String(tabBtns[t].innerText || tabBtns[t].textContent || tabBtns[t].getAttribute('aria-label') || '').trim();
                  if (codeTabRe.test(label)) {
                    clickEl(tabBtns[t]);
                    break;
                  }
                }
              }
              return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
            }

            // Priority 4: Rendered page snapshot for non-AI web pages once DOM has meaningful content
            if (document.readyState !== 'complete') {
              return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
            }
            var bodyText = bodyTextNow.trim();
            var docHtml = document.documentElement ? ('<!DOCTYPE html>\n' + document.documentElement.outerHTML) : '';
            if (bodyText.length < 40 && docHtml.length < 800) {
              return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
            }
            return JSON.stringify({
              status: 'snapshot',
              html: docHtml,
              title: title,
              finalUrl: href,
              textLen: bodyText.length,
              isAiHost: isAiHost
            });
          } catch (err) {
            return JSON.stringify({ status: 'pending' });
          }
        })();
    """.trimIndent()
}
