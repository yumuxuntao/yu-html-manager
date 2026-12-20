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
 * Pipeline:
 * 1) Fast HTTP GET (redirect-following without cross-origin cookie leak, gzip, charset sniffing)
 *    for direct/static HTML.
 * 2) Offscreen hardened Android WebView extractor for JS-rendered AI share pages & SPAs, prioritizing:
 *    iframe[srcdoc] -> visible same-origin iframe -> artifact iframe[src] (skipping failed/bootstrapper
 *    shells) -> embedded full HTML code block -> embedded JSON HTML fallback -> rendered DOM snapshot.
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
    private const val WEBVIEW_TIMEOUT_MS = 13_500L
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

    // Narrow artifact/sandbox iframe hosts (excludes Google avatar hosts like lh3.googleusercontent.com)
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

        netExecutor.execute {
            val httpResp = try {
                fetchViaHttpWithFallback(cleanUrl, useWebViewCookies = false, referer = null)
            } catch (e: Exception) {
                Log.w(TAG, "HTTP stage failed for $cleanUrl: ${e.message}")
                null
            }

            if (httpResp != null && httpResp.statusCode in 200..299) {
                val mime = httpResp.contentType.substringBefore(';').trim().lowercase()
                val isSvg = mime == "image/svg+xml" || httpResp.finalUrl.lowercase().substringBefore('?').endsWith(".svg")
                if (!isSvg && (mime.startsWith("image/") || BLOCKED_BINARY_MIME_PREFIXES.any { mime.startsWith(it) } || mime in BLOCKED_BINARY_MIMES)) {
                    onError("该链接指向非 HTML 文件（$mime），无法作为网页导入")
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
                    onSuccess(
                        FetchResult(
                            html = prepared,
                            title = title,
                            finalUrl = httpResp.finalUrl,
                            sourceKind = "http-static"
                        )
                    )
                    return@execute
                }
            }

            // Embedded JSON HTML fallback (e.g., Gemini AF_initDataCallback raw HTML payload)
            val embeddedFallback = httpResp
                ?.takeIf { it.statusCode in 200..299 }
                ?.body
                ?.let { extractEmbeddedHtmlFromRawPage(it) }
            val startUrl = httpResp?.finalUrl ?: cleanUrl

            // Stage 2: Offscreen hardened Android WebView extraction for Gemini share/Canvas, Claude artifacts, SPAs
            extractViaOffscreenWebView(
                activity = activity,
                appContext = appContext,
                targetUrl = startUrl,
                httpFallback = httpResp?.takeIf { it.statusCode in 200..299 },
                embeddedFallbackHtml = embeddedFallback,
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
        // Strict UTF-8 check first (preserves valid UTF-8 even if meta charset is misleading)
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
     * Rejects tiny postMessage-listener sandbox bootstrapper shells (e.g., empty body with only
     * a message-listener script) so extraction can advance to code-block / DOM snapshot fallback.
     */
    private fun isSubstantialArtifactHtml(html: String): Boolean {
        if (!looksLikeUsableHtml(html)) return false
        val lower = html.lowercase()
        if (lower.contains("<svg") || lower.contains("<canvas") || lower.contains("<table")) {
            return true
        }
        val visibleLen = estimateVisibleTextLength(html)
        if (visibleLen >= 60) return true
        // Reject tiny shell whose only job is waiting for postMessage from parent frame
        val looksLikeBootstrap = lower.contains("addeventlistener") &&
            lower.contains("message") &&
            visibleLen < 30 &&
            html.length < 12_000
        return !looksLikeBootstrap && html.length >= 260
    }

    /**
     * Scans raw SSR / AF_initDataCallback / Next.js JSON payloads for an embedded full HTML document,
     * including leading whitespace, Markdown ```html fences, and double-encoded JSON strings.
     */
    private fun extractEmbeddedHtmlFromRawPage(rawBody: String): String? {
        if (rawBody.length < 200) return null
        var best: String? = null

        val markerRegex = Regex(
            "\"(?:\\\\[nrt]|\\s)*(?:```(?:html|htm|xhtml)?(?:\\\\n|\\n))?(?:<!doctype\\s+html|<html|\\\\u003c!doctype|\\\\u003chtml|\\\\\"<!doctype|\\\\\"<html)",
            RegexOption.IGNORE_CASE
        )

        var hits = 0
        for (match in markerRegex.findAll(rawBody)) {
            if (hits >= 16) break
            hits++
            val idx = match.range.first
            val endQuote = findJsonStringEnd(rawBody, idx)
            if (endQuote <= idx + 40 || endQuote - idx > 4 * 1024 * 1024) continue
            val literal = rawBody.substring(idx, endQuote + 1)
            val decoded = try {
                JSONTokener(literal).nextValue() as? String
            } catch (_: Exception) {
                null
            } ?: continue

            val candidate = unwrapEmbeddedHtmlCandidate(decoded) ?: continue
            if (candidate.length > (best?.length ?: 100)) {
                best = candidate
            }
        }
        return best
    }

    private fun unwrapEmbeddedHtmlCandidate(decoded: String): String? {
        var text = decoded.trim()
        // Handle double-encoded JSON string
        if (text.startsWith("\"") && text.endsWith("\"") && text.length > 40) {
            val inner = try {
                JSONTokener(text).nextValue() as? String
            } catch (_: Exception) {
                null
            }
            if (!inner.isNullOrBlank()) {
                text = inner.trim()
            }
        }
        // Handle fenced Markdown ```html ... ```
        if (text.startsWith("```")) {
            val firstNl = text.indexOf('\n')
            val lastFence = text.lastIndexOf("```")
            if (firstNl > 0 && lastFence > firstNl) {
                text = text.substring(firstNl + 1, lastFence).trim()
            }
        }
        val lower = text.lowercase()
        val hasDoc = lower.contains("<!doctype html") || (lower.contains("<html") && lower.contains("</html>"))
        if (!hasDoc || !lower.contains("</html>")) return null
        return text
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

    @SuppressLint("SetJavaScriptEnabled")
    private fun extractViaOffscreenWebView(
        activity: Activity?,
        appContext: Context,
        targetUrl: String,
        httpFallback: HttpResponseData?,
        embeddedFallbackHtml: String?,
        onSuccess: (FetchResult) -> Unit,
        onError: (String) -> Unit
    ) {
        val finished = AtomicBoolean(false)
        val fallbackStarted = AtomicBoolean(false)
        val observedArtifactFrames = Collections.synchronizedList(ArrayList<String>())
        val attemptedIframeUrls = Collections.synchronizedSet(HashSet<String>())
        val latestSnapshot = AtomicReference<FetchResult?>(null)
        val currentLoadedUrl = AtomicReference(targetUrl)

        mainHandler.post {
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
                finishWithError("导入已取消")
            }
            cancelHook = hook
            activeCancelHooks.add(hook)

            fun tryResolveWithFallbacks(loginWallDetected: Boolean) {
                if (finished.get() || !fallbackStarted.compareAndSet(false, true)) return
                val iframeCandidates = synchronized(observedArtifactFrames) {
                    observedArtifactFrames.toList().reversed()
                }
                val referer = currentLoadedUrl.get()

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

                    if (!embeddedFallbackHtml.isNullOrBlank()) {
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
                        finishWithError("该链接需要登录才能访问。请先在原应用开启「公开分享」再分享链接，或直接复制 HTML 代码粘贴导入。")
                        return@execute
                    }

                    val snap = latestSnapshot.get()
                    if (snap != null && looksLikeUsableHtml(snap.html)) {
                        finishWithSuccess(snap)
                        return@execute
                    }

                    if (httpFallback != null && looksLikeUsableHtml(httpFallback.body)) {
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

                    finishWithError("无法从该链接提取 HTML，请确认链接可公开访问，或直接复制 HTML 代码粘贴导入。")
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
                    // Hardening: block local file/content/geo access from untrusted pages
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
                    // Strip "; wv" token so Google/Gemini serves standard mobile Chrome page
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
                        val skipJson = synchronized(attemptedIframeUrls) {
                            JSONArray(attemptedIframeUrls.toList()).toString()
                        }
                        val js = "window.__hvSkipUrls = $skipJson;\n$DOM_EXTRACTION_JS"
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
                                    "srcdoc", "blob-html", "same-origin-iframe", "code-html" -> {
                                        val extracted = obj.optString("html")
                                        if (extracted.isNotBlank()) {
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
                                                // Failed or empty bootstrapper shell: URL is now in attemptedIframeUrls,
                                                // so the next tick immediately advances to code-html / snapshot.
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
                                        if (html.isNotBlank()) {
                                            latestSnapshot.set(
                                                FetchResult(
                                                    html = ensureBaseHref(html, finalUrl),
                                                    title = pageTitle ?: extractHtmlTitle(html),
                                                    finalUrl = finalUrl,
                                                    sourceKind = "dom-snapshot"
                                                )
                                            )
                                        }
                                        if (textLen >= 160 && kotlin.math.abs(textLen - lastSnapshotLen) < 30) {
                                            snapshotStableTicks++
                                        } else {
                                            snapshotStableTicks = 0
                                            lastSnapshotLen = textLen
                                        }
                                        val elapsed = System.currentTimeMillis() - startedAt
                                        val requiredStableTicks = if (isAiHost) 5 else 2
                                        val minWaitMs = if (isAiHost) 4_200L else 1_200L
                                        if (snapshotStableTicks >= requiredStableTicks && elapsed >= minWaitMs) {
                                            val snap = latestSnapshot.get()
                                            if (snap != null) {
                                                if (isAiHost && !embeddedFallbackHtml.isNullOrBlank()) {
                                                    finishWithSuccess(
                                                        FetchResult(
                                                            html = embeddedFallbackHtml,
                                                            title = extractHtmlTitle(embeddedFallbackHtml) ?: snap.title,
                                                            finalUrl = finalUrl,
                                                            sourceKind = "embedded-json"
                                                        )
                                                    )
                                                } else {
                                                    finishWithSuccess(snap)
                                                }
                                                return@evaluateJavascript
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
                        // Block non-http(s) navigations (file://, content://, intent://, market://, tel:, etc.)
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
                                host.startsWith("lh") && host.endsWith("googleusercontent.com")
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
                        ensurePollingStarted(700L)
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
                mainHandler.postDelayed(kickTask, 3_500L)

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

    /**
     * Inserts <base href="..."> after the real <head> tag while skipping HTML comments and <script>/<style> blocks.
     */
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
     * Runs inside the offscreen WebView to detect & extract:
     * 1) Sandboxed HTML artifact iframes (srcdoc, blob:, data:text/html, visible same-origin, or artifact host src)
     * 2) Full HTML code blocks on AI share pages (Gemini / ChatGPT / Claude / DeepSeek / Kimi / etc.)
     * 3) Login-wall redirects (accounts.google.com, exact /ServiceLogin|/signin|/login paths)
     * 4) Full rendered DOM snapshot for normal web pages
     */
    private val DOM_EXTRACTION_JS = """
        (function() {
          try {
            var href = String(location.href || '');
            var host = String(location.hostname || '').toLowerCase();
            var pathname = String(location.pathname || '');
            var title = String(document.title || '').trim();
            var skipUrls = Array.isArray(window.__hvSkipUrls) ? window.__hvSkipUrls : [];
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
            }

            // Priority 4: Rendered page snapshot once DOM has meaningful content
            if (document.readyState !== 'complete') {
              return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
            }
            var bodyText = (document.body && document.body.innerText) ? document.body.innerText.trim() : '';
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
