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
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.Collections
import java.util.LinkedHashMap
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.GZIPInputStream
import java.util.zip.InflaterInputStream

/**
 * High-speed HTML fetcher and extractor for shared web & AI links (Gemini share/Canvas,
 * Claude artifacts, ChatGPT, DeepSeek, Kimi, static web pages, etc.).
 *
 * Sub-second speed architecture:
 * 1) Zero-delay native speculative pre-fetch: triggered directly on Android Intent arrival in
 *    parallel with Capacitor/React boot and queue persistence; fetchHtml() attaches to the
 *    in-flight or cached job with zero wasted round-trip.
 * 2) Parallel Race for AI dynamic hosts (g.co, gemini.google.com, claude.ai, etc.):
 *    - Branch A: Fast HTTP GET + AF_initDataCallback / JSON-in-JSON / \u003c & \x3c extractor.
 *    - Branch B: Hardened offscreen WebView (HTTP/2 + QUIC + Brotli) started at t=0ms with:
 *      * 0ms blocking of non-essential subresources (fonts, images, media, analytics, OneGoogle).
 *      * MutationObserver auto-dismissal of Gemini's "此应用是由其他用户创建的 / Continue" dialog.
 *      * Document-start hooks across ALL frames: XHR/fetch (incl. streaming readyState=3),
 *        postMessage / MessagePort, iframe.srcdoc + setAttribute('srcdoc'), document.write/writeln,
 *        Blob URLs, and fast DOMContentLoaded/MutationObserver subframe capture (250ms grace).
 *    Whichever branch extracts clean user HTML first wins immediately and cancels the other.
 * 3) Static / non-AI pages finish directly in Stage 1 HTTP without creating a WebView.
 */
object HtmlUrlFetcher {

    data class FetchResult(
        val kind: String = "html", // "html" | "pdf" | "doc" | "docx"
        val html: String = "",
        val title: String? = null,
        val fileName: String? = null,
        val mimeType: String? = null,
        val finalUrl: String,
        val sourceKind: String,
        val nativeAbsPath: String? = null,
        val nativeRelPath: String? = null,
        val byteLength: Long = 0L,
        val sha256: String? = null
    )

    private class BlockedMediaException(message: String) : Exception(message)

    private data class CachedHtmlEntry(
        val result: FetchResult,
        val cachedAtMs: Long
    )

    private data class HttpResponseData(
        val finalUrl: String,
        val statusCode: Int,
        val contentType: String,
        val body: String = "",
        val binaryKind: String? = null, // "pdf" | "doc" | "docx"
        val fileName: String? = null,
        val nativeAbsPath: String? = null,
        val nativeRelPath: String? = null,
        val byteLength: Long = 0L,
        val sha256: String? = null
    )

    private class InFlightJob(
        val url: String
    ) {
        val lock = Any()
        val cancelled = AtomicBoolean(false)
        var finished: Boolean = false
        var result: FetchResult? = null
        var error: String? = null
        var completedAtMs: Long = 0L
        val listeners = ArrayList<Pair<(FetchResult) -> Unit, (String) -> Unit>>()
        val cancelHooks = CopyOnWriteArrayList<() -> Unit>()
        var ttlCleanup: Runnable? = null
    }

    private const val TAG = "HtmlUrlFetcher"
    private const val HTTP_CONNECT_TIMEOUT_MS = 6_000
    private const val HTTP_READ_TIMEOUT_MS = 8_000
    private const val WEBVIEW_TIMEOUT_MS = 18_500L
    private const val POLL_INTERVAL_MS = 100L
    private const val SUBFRAME_GRACE_MS = 150L
    private const val PREFETCH_TTL_MS = 20_000L
    private const val HTML_CACHE_TTL_MS = 60_000L
    private const val HTML_CACHE_MAX_ENTRIES = 8
    private const val MAX_REDIRECTS = 8
    private const val MAX_FETCH_BYTES = 15 * 1024 * 1024
    private const val MAX_BINARY_FETCH_BYTES = 50L * 1024 * 1024
    private const val HEAD_SNIFF_BYTES = 8 * 1024

    private const val MOBILE_CHROME_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

    private val netExecutor = Executors.newCachedThreadPool { r ->
        Thread(r, "hv-url-fetch").apply { isDaemon = true }
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val inFlightJobs = ConcurrentHashMap<String, InFlightJob>()
    private val htmlCacheLock = Any()
    private val htmlResultCache = object : LinkedHashMap<String, CachedHtmlEntry>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedHtmlEntry>?): Boolean {
            return size > HTML_CACHE_MAX_ENTRIES
        }
    }

    private val AI_DYNAMIC_HOSTS = listOf(
        "gemini.google.com",
        "g.co",
        "bard.google.com",
        "claude.ai",
        "claude.site",
        "claudeusercontent.com",
        "chatgpt.com",
        "chat.openai.com",
        "oaiusercontent.com",
        "chat.deepseek.com",
        "kimi.moonshot.cn",
        "kimi.com",
        "doubao.com",
        "tongyi.aliyun.com",
        "qianwen.com",
        "yuanbao.tencent.com",
        "yb.tencent.com",
        "yuanbao.qq.com",
        "hunyuan.tencent.com",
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
        "frame.claudeusercontent.com",
        "claudeusercontent.com",
        "web-sandbox.oaiusercontent.com",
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
        "application/zip",
        "application/gzip",
        "application/x-rar-compressed",
        "application/x-7z-compressed",
        "application/vnd.android.package-archive",
        "application/x-msdownload",
        "application/vnd.ms-excel",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    )

    private val BLOCKED_BINARY_EXTENSIONS = listOf(
        ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".avif",
        ".zip", ".rar", ".7z", ".gz", ".tar", ".apk", ".exe", ".dmg",
        ".mp4", ".mkv", ".mov", ".webm", ".mp3", ".wav", ".flac", ".ogg", ".m4a",
        ".xls", ".xlsx", ".ppt", ".pptx"
    )

    private val BLOCKED_TELEMETRY_HOSTS = listOf(
        "fonts.googleapis.com",
        "fonts.gstatic.com",
        "www.google-analytics.com",
        "analytics.google.com",
        "googletagmanager.com",
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "ogs.google.com",
        "lh3.googleusercontent.com",
        "lh4.googleusercontent.com",
        "lh5.googleusercontent.com",
        "lh6.googleusercontent.com",
        "sentry.io",
        "mixpanel.com",
        "segment.io",
        "hotjar.com",
        "clarity.ms"
    )

    private val BLOCKED_SUBRESOURCE_EXTENSIONS = listOf(
        ".woff2", ".woff", ".ttf", ".otf", ".eot",
        ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".avif", ".bmp",
        ".mp4", ".webm", ".mp3", ".wav", ".ogg", ".m4a"
    )

    private fun getCachedHtmlResult(url: String): FetchResult? {
        synchronized(htmlCacheLock) {
            val entry = htmlResultCache[url] ?: return null
            if (System.currentTimeMillis() - entry.cachedAtMs >= HTML_CACHE_TTL_MS) {
                htmlResultCache.remove(url)
                return null
            }
            return entry.result
        }
    }

    private fun putCachedHtmlResult(url: String, result: FetchResult) {
        if (result.kind != "html" || result.html.isBlank()) return
        synchronized(htmlCacheLock) {
            htmlResultCache[url] = CachedHtmlEntry(result, System.currentTimeMillis())
        }
    }

    private fun ensureHtmlMetrics(res: FetchResult): FetchResult {
        if (res.kind != "html") return res
        if (!res.sha256.isNullOrBlank() && res.byteLength > 0L) return res
        val bytes = res.html.toByteArray(Charsets.UTF_8)
        val sha = MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { "%02x".format(it) }
        return res.copy(
            byteLength = bytes.size.toLong(),
            sha256 = sha
        )
    }

    /**
     * Speculatively starts fetching a shared URL immediately when Android delivers the Intent,
     * overlapping network & WebView hydration with Capacitor/React startup.
     */
    fun prefetch(
        activity: Activity?,
        appContext: Context,
        rawUrl: String
    ) {
        val cleanUrl = rawUrl.trim()
        if (!isValidHttpUrl(cleanUrl)) return
        if (getCachedHtmlResult(cleanUrl) != null) return

        val existing = inFlightJobs[cleanUrl]
        if (existing != null) {
            val reusable = synchronized(existing.lock) {
                !existing.cancelled.get() && (
                    !existing.finished ||
                        (existing.result != null && (System.currentTimeMillis() - existing.completedAtMs) < PREFETCH_TTL_MS)
                    )
            }
            if (reusable) return
            inFlightJobs.remove(cleanUrl, existing)
        }

        val job = InFlightJob(cleanUrl)
        if (inFlightJobs.putIfAbsent(cleanUrl, job) != null) return
        startJobExecution(job, activity?.let(::WeakReference), appContext.applicationContext)
    }

    fun cancelPrefetchIfUnclaimed(rawUrl: String) {
        val cleanUrl = rawUrl.trim()
        val job = inFlightJobs[cleanUrl] ?: return
        val hasListeners = synchronized(job.lock) { job.listeners.isNotEmpty() }
        if (!hasListeners) {
            cancelJob(job, "已取消预加载")
        }
    }

    fun cancelAllActive() {
        val jobs = inFlightJobs.values.toList()
        for (job in jobs) {
            cancelJob(job, "已取消链接导入")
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
        if (!isValidHttpUrl(cleanUrl)) {
            val scheme = try { Uri.parse(cleanUrl).scheme?.lowercase() } catch (_: Exception) { null }
            onError(if (scheme == null) "链接格式无效" else "仅支持 http / https 网页链接")
            return
        }

        val safeAppContext = appContext.applicationContext
        val activityRef = activity?.let(::WeakReference)

        // 0ms hit from 60s TTL in-memory HTML LRU cache
        getCachedHtmlResult(cleanUrl)?.let { cachedHtml ->
            onSuccess(cachedHtml)
            return
        }

        // Attach to an in-flight or freshly completed speculative pre-fetch if present
        repeat(2) {
            val existing = inFlightJobs[cleanUrl]
            if (existing != null) {
                var cachedResult: FetchResult? = null
                var attached = false
                synchronized(existing.lock) {
                    if (!existing.cancelled.get()) {
                        if (existing.finished) {
                            val res = existing.result
                            if (res != null && (System.currentTimeMillis() - existing.completedAtMs) < PREFETCH_TTL_MS) {
                                cachedResult = res
                                existing.result = null
                                existing.ttlCleanup?.let { mainHandler.removeCallbacks(it) }
                                existing.ttlCleanup = null
                            }
                        } else {
                            existing.listeners.add(onSuccess to onError)
                            attached = true
                        }
                    }
                }
                if (cachedResult != null) {
                    inFlightJobs.remove(cleanUrl, existing)
                    onSuccess(cachedResult!!)
                    return
                }
                if (attached) {
                    return
                }
                inFlightJobs.remove(cleanUrl, existing)
            }

            val newJob = InFlightJob(cleanUrl)
            synchronized(newJob.lock) {
                newJob.listeners.add(onSuccess to onError)
            }
            if (inFlightJobs.putIfAbsent(cleanUrl, newJob) == null) {
                startJobExecution(newJob, activityRef, safeAppContext)
                return
            }
        }

        // Fallback if contention persisted across both retries
        val directJob = InFlightJob(cleanUrl)
        synchronized(directJob.lock) {
            directJob.listeners.add(onSuccess to onError)
        }
        startJobExecution(directJob, activityRef, safeAppContext)
    }

    private fun isValidHttpUrl(cleanUrl: String): Boolean {
        if (cleanUrl.isBlank()) return false
        val parsed = try {
            Uri.parse(cleanUrl)
        } catch (_: Exception) {
            return false
        }
        val scheme = parsed.scheme?.lowercase()
        return (scheme == "http" || scheme == "https") && !parsed.host.isNullOrBlank()
    }

    private fun deleteTempBinaryPath(path: String?) {
        if (path.isNullOrBlank()) return
        try {
            File(path).delete()
        } catch (_: Exception) {
            // Ignore temp cleanup failure
        }
    }

    private fun completeJobSuccess(job: InFlightJob, rawRes: FetchResult) {
        val res = ensureHtmlMetrics(rawRes)
        val toNotify: List<Pair<(FetchResult) -> Unit, (String) -> Unit>>
        var keepForPrefetch = false
        var discarded = false
        synchronized(job.lock) {
            if (job.finished || job.cancelled.get()) {
                discarded = true
                toNotify = emptyList()
            } else {
                job.finished = true
                job.completedAtMs = System.currentTimeMillis()
                toNotify = job.listeners.toList()
                job.listeners.clear()
                keepForPrefetch = toNotify.isEmpty() && !job.cancelled.get()
                if (keepForPrefetch) {
                    job.result = res
                }
            }
        }

        if (discarded) {
            if (res.kind != "html") {
                deleteTempBinaryPath(res.nativeAbsPath)
            }
            return
        }

        if (res.kind == "html") {
            putCachedHtmlResult(job.url, res)
        }

        if (keepForPrefetch) {
            val cleanup = Runnable {
                var toDelete: String? = null
                synchronized(job.lock) {
                    val unclaimed = job.result
                    if (unclaimed != null && unclaimed.kind != "html" && !unclaimed.nativeAbsPath.isNullOrBlank()) {
                        toDelete = unclaimed.nativeAbsPath
                        job.result = null
                    }
                    job.ttlCleanup = null
                }
                inFlightJobs.remove(job.url, job)
                deleteTempBinaryPath(toDelete)
            }
            synchronized(job.lock) {
                if (inFlightJobs[job.url] === job && job.result != null && !job.cancelled.get()) {
                    job.ttlCleanup = cleanup
                    mainHandler.postDelayed(cleanup, PREFETCH_TTL_MS)
                }
            }
        } else {
            inFlightJobs.remove(job.url, job)
        }

        runCancelHooks(job)

        for ((onSuccess, _) in toNotify) {
            try {
                onSuccess(res)
            } catch (e: Exception) {
                Log.w(TAG, "Success callback error: ${e.message}")
            }
        }
    }

    private fun completeJobError(job: InFlightJob, message: String) {
        val toNotify: List<Pair<(FetchResult) -> Unit, (String) -> Unit>>
        synchronized(job.lock) {
            if (job.finished) return
            job.finished = true
            job.error = message
            job.ttlCleanup?.let { mainHandler.removeCallbacks(it) }
            job.ttlCleanup = null
            toNotify = job.listeners.toList()
            job.listeners.clear()
        }
        inFlightJobs.remove(job.url, job)
        runCancelHooks(job)

        for ((_, onError) in toNotify) {
            try {
                onError(message)
            } catch (e: Exception) {
                Log.w(TAG, "Error callback error: ${e.message}")
            }
        }
    }

    private fun cancelJob(job: InFlightJob, reason: String) {
        job.cancelled.set(true)
        var unclaimedBinaryPath: String? = null
        val toNotify: List<Pair<(FetchResult) -> Unit, (String) -> Unit>>
        synchronized(job.lock) {
            job.ttlCleanup?.let { mainHandler.removeCallbacks(it) }
            job.ttlCleanup = null
            val res = job.result
            if (res != null && res.kind != "html" && !res.nativeAbsPath.isNullOrBlank()) {
                unclaimedBinaryPath = res.nativeAbsPath
            }
            job.result = null
            if (!job.finished) {
                job.finished = true
                job.error = reason
                toNotify = job.listeners.toList()
                job.listeners.clear()
            } else {
                toNotify = emptyList()
            }
        }
        inFlightJobs.remove(job.url, job)
        deleteTempBinaryPath(unclaimedBinaryPath)
        runCancelHooks(job)

        for ((_, onError) in toNotify) {
            try {
                onError(reason)
            } catch (e: Exception) {
                Log.w(TAG, "Error callback error: ${e.message}")
            }
        }
    }

    /**
     * Atomically registers a cleanup/abort hook ONLY if the job is still active.
     * Eliminates any race where a job completes and drains cancelHooks before a branch registers.
     */
    private fun registerCancelHookIfActive(job: InFlightJob, hook: () -> Unit): Boolean {
        synchronized(job.lock) {
            if (job.finished || job.cancelled.get()) return false
            job.cancelHooks.add(hook)
            return true
        }
    }

    private fun runCancelHooks(job: InFlightJob) {
        val hooks = job.cancelHooks.toList()
        job.cancelHooks.clear()
        for (hook in hooks) {
            try {
                hook()
            } catch (_: Exception) {
                // Ignore cleanup error during teardown
            }
        }
    }

    private fun isJobActive(job: InFlightJob): Boolean {
        if (job.cancelled.get()) return false
        return synchronized(job.lock) { !job.finished }
    }

    private fun startJobExecution(
        job: InFlightJob,
        activityRef: WeakReference<Activity>?,
        appContext: Context
    ) {
        val cleanUrl = job.url
        val initialHost = Uri.parse(cleanUrl).host?.lowercase() ?: ""
        val isDirectDoc = isDirectDocumentUrl(cleanUrl)
        val isAiInitial = !isDirectDoc && isAiOrDynamicHost(initialHost)

        val httpFallbackRef = AtomicReference<HttpResponseData?>(null)
        val embeddedFallbackRef = AtomicReference<String?>(null)
        val activeConnRef = AtomicReference<HttpURLConnection?>(null)
        val httpStageLatch = if (isAiInitial) CountDownLatch(1) else null

        val httpAbortHook: () -> Unit = {
            try {
                activeConnRef.getAndSet(null)?.disconnect()
            } catch (_: Exception) {
                // Ignore socket abort error
            }
        }
        if (!registerCancelHookIfActive(job, httpAbortHook)) {
            httpStageLatch?.countDown()
            return
        }

        // For AI dynamic hosts (g.co, gemini.google.com, claude.ai, etc.) — unless URL is a direct
        // .pdf/.doc/.docx file — race Stage 2 WebView immediately at t=0ms in parallel with Stage 1 HTTP.
        if (isAiInitial) {
            extractViaOffscreenWebView(
                job = job,
                activityRef = activityRef,
                appContext = appContext,
                targetUrl = cleanUrl,
                httpFallbackRef = httpFallbackRef,
                embeddedFallbackRef = embeddedFallbackRef,
                httpStageLatch = httpStageLatch
            )
        }

        netExecutor.execute {
            try {
                if (!isJobActive(job)) return@execute

                var blockedError: String? = null
                val httpResp = try {
                    fetchViaHttpWithFallback(
                        appContext = appContext,
                        url = cleanUrl,
                        useWebViewCookies = isAiInitial || isDirectDoc,
                        referer = null,
                        activeConnRef = activeConnRef,
                        shouldAbort = { !isJobActive(job) }
                    )
                } catch (e: BlockedMediaException) {
                    blockedError = e.message ?: "该链接指向不支持的文件类型，无法导入"
                    null
                } catch (e: Exception) {
                    Log.w(TAG, "HTTP stage failed for $cleanUrl: ${e.message}")
                    null
                } finally {
                    activeConnRef.set(null)
                }

                if (!isJobActive(job)) return@execute

                if (blockedError != null) {
                    completeJobError(job, blockedError!!)
                    return@execute
                }

                if (httpResp != null && httpResp.statusCode in 200..299) {
                    // Direct PDF / DOC / DOCX streamed to native inbox
                    if (httpResp.binaryKind != null) {
                        completeJobSuccess(
                            job,
                            FetchResult(
                                kind = httpResp.binaryKind,
                                html = "",
                                title = stripExtension(httpResp.fileName),
                                fileName = httpResp.fileName,
                                mimeType = httpResp.contentType,
                                finalUrl = httpResp.finalUrl,
                                sourceKind = "http-binary",
                                nativeAbsPath = httpResp.nativeAbsPath,
                                nativeRelPath = httpResp.nativeRelPath,
                                byteLength = httpResp.byteLength,
                                sha256 = httpResp.sha256
                            )
                        )
                        return@execute
                    }

                    val mime = httpResp.contentType.substringBefore(';').trim().lowercase()
                    val isSvg = mime == "image/svg+xml" || httpResp.finalUrl.lowercase().substringBefore('?').endsWith(".svg")
                    if (!isSvg && (mime.startsWith("image/") || BLOCKED_BINARY_MIME_PREFIXES.any { mime.startsWith(it) } || mime in BLOCKED_BINARY_MIMES)) {
                        completeJobError(job, "该链接指向非 HTML/文档文件（$mime），无法导入")
                        return@execute
                    }

                    // Direct static HTML / SVG / raw file: return immediately without WebView
                    if (!needsWebViewRendering(httpResp.finalUrl, mime, httpResp.body)) {
                        val prepared = if (isSvg) {
                            httpResp.body
                        } else {
                            ensureBaseHref(httpResp.body, httpResp.finalUrl)
                        }
                        completeJobSuccess(
                            job,
                            FetchResult(
                                kind = "html",
                                html = prepared,
                                title = extractHtmlTitle(prepared),
                                mimeType = mime.ifBlank { "text/html" },
                                finalUrl = httpResp.finalUrl,
                                sourceKind = "http-static"
                            )
                        )
                        return@execute
                    }

                    httpFallbackRef.set(httpResp)
                }

                val startUrl = httpResp?.finalUrl ?: cleanUrl
                val isAiUrl = isAiInitial || isAiOrDynamicHost(Uri.parse(startUrl).host ?: "")

                // Fast path: extract embedded Canvas/HTML directly from SSR / AF_initDataCallback / JSON
                val embeddedFallback = httpResp
                    ?.takeIf { it.statusCode in 200..299 }
                    ?.body
                    ?.let { extractEmbeddedHtmlFromRawPage(it) }

                if (!embeddedFallback.isNullOrBlank()) {
                    embeddedFallbackRef.set(embeddedFallback)
                    if (isAiUrl && isCleanUserHtmlDocument(embeddedFallback)) {
                        completeJobSuccess(
                            job,
                            FetchResult(
                                kind = "html",
                                html = embeddedFallback,
                                title = extractHtmlTitle(embeddedFallback),
                                mimeType = "text/html",
                                finalUrl = startUrl,
                                sourceKind = "embedded-json-fast"
                            )
                        )
                        return@execute
                    }
                }

                // If Stage 2 WebView was not launched in parallel (non-AI URL that turned out to be an SPA), launch now.
                if (!isAiInitial && isJobActive(job)) {
                    extractViaOffscreenWebView(
                        job = job,
                        activityRef = activityRef,
                        appContext = appContext,
                        targetUrl = startUrl,
                        httpFallbackRef = httpFallbackRef,
                        embeddedFallbackRef = embeddedFallbackRef,
                        httpStageLatch = null
                    )
                }
            } finally {
                httpStageLatch?.countDown()
            }
        }
    }

    private fun fetchViaHttpWithFallback(
        appContext: Context,
        url: String,
        useWebViewCookies: Boolean,
        referer: String?,
        activeConnRef: AtomicReference<HttpURLConnection?>? = null,
        shouldAbort: () -> Boolean = { false }
    ): HttpResponseData {
        return try {
            fetchViaHttp(appContext, url, useWebViewCookies, referer, activeConnRef, shouldAbort)
        } catch (e: BlockedMediaException) {
            throw e
        } catch (e: Exception) {
            if (!shouldAbort() && url.startsWith("http://", ignoreCase = true)) {
                val upgraded = "https://" + url.substring(7)
                fetchViaHttp(appContext, upgraded, useWebViewCookies, referer, activeConnRef, shouldAbort)
            } else {
                throw e
            }
        }
    }

    private fun fetchViaHttp(
        appContext: Context,
        startUrl: String,
        useWebViewCookies: Boolean,
        referer: String?,
        activeConnRef: AtomicReference<HttpURLConnection?>? = null,
        shouldAbort: () -> Boolean = { false }
    ): HttpResponseData {
        var currentUrl = startUrl
        var redirects = 0

        while (redirects <= MAX_REDIRECTS) {
            if (shouldAbort()) throw Exception("已取消链接导入")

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
                setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,*/*;q=0.8")
                setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7")
                setRequestProperty("Accept-Encoding", "gzip, deflate")
                setRequestProperty("Connection", "keep-alive")
                if (!hopCookie.isNullOrBlank()) {
                    setRequestProperty("Cookie", hopCookie)
                }
                if (!referer.isNullOrBlank() && redirects == 0) {
                    setRequestProperty("Referer", referer)
                }
            }
            activeConnRef?.set(conn)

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

                val rawContentType = conn.contentType ?: ""
                val mime = rawContentType.substringBefore(';').trim().lowercase()
                val contentDisposition = conn.getHeaderField("Content-Disposition")
                val headerFileName = parseFileNameFromContentDisposition(contentDisposition)
                    ?: extractFileNameFromUrl(currentUrl)

                val isSvg = mime == "image/svg+xml" || currentUrl.lowercase().substringBefore('?').endsWith(".svg")
                if (!isSvg && mime.isNotBlank() && mime != "application/octet-stream" &&
                    (mime.startsWith("image/") ||
                        BLOCKED_BINARY_MIME_PREFIXES.any { mime.startsWith(it) } ||
                        mime in BLOCKED_BINARY_MIMES)
                ) {
                    throw BlockedMediaException("该链接指向非 HTML/文档文件（$mime），无法导入")
                }

                val rawStream: InputStream = conn.inputStream
                val decodedStream: InputStream = when (conn.contentEncoding?.lowercase()?.trim()) {
                    "gzip" -> GZIPInputStream(rawStream)
                    "deflate" -> InflaterInputStream(rawStream)
                    else -> rawStream
                }

                return decodedStream.use { stream ->
                    val headOut = ByteArrayOutputStream(HEAD_SNIFF_BYTES)
                    val readBuf = ByteArray(16 * 1024)
                    var eofReached = false
                    while (headOut.size() < HEAD_SNIFF_BYTES) {
                        if (shouldAbort()) throw Exception("已取消链接导入")
                        val want = minOf(readBuf.size, HEAD_SNIFF_BYTES - headOut.size())
                        val n = stream.read(readBuf, 0, want)
                        if (n <= 0) {
                            eofReached = true
                            break
                        }
                        headOut.write(readBuf, 0, n)
                    }
                    val headBytes = headOut.toByteArray()

                    val detectedKind = detectHttpDocumentKind(headBytes, mime, headerFileName, currentUrl)
                        ?: throw BlockedMediaException(
                            "该链接指向不支持的二进制文件（${mime.ifBlank { headerFileName ?: "binary" }}），无法导入"
                        )

                    if (detectedKind == "pdf" || detectedKind == "doc" || detectedKind == "docx") {
                        val captureId = UUID.randomUUID().toString()
                        val vault = HtmlFileVault.getInstance(appContext)
                        val targetFile = vault.createInboxBinaryFile(captureId)
                        val tmpFile = File(targetFile.parentFile, "${targetFile.name}.tmp")
                        val digest = MessageDigest.getInstance("SHA-256")
                        var totalBytes = 0L

                        try {
                            FileOutputStream(tmpFile).use { out ->
                                if (headBytes.isNotEmpty()) {
                                    out.write(headBytes)
                                    digest.update(headBytes)
                                    totalBytes += headBytes.size
                                }
                                if (!eofReached) {
                                    while (true) {
                                        if (shouldAbort()) throw Exception("已取消链接导入")
                                        val n = stream.read(readBuf)
                                        if (n <= 0) break
                                        totalBytes += n
                                        if (totalBytes > MAX_BINARY_FETCH_BYTES) {
                                            throw BlockedMediaException("文档体积超过 50 MB 上限")
                                        }
                                        digest.update(readBuf, 0, n)
                                        out.write(readBuf, 0, n)
                                    }
                                }
                            }
                            if (!tmpFile.renameTo(targetFile)) {
                                tmpFile.copyTo(targetFile, overwrite = true)
                                tmpFile.delete()
                            }
                        } catch (e: Exception) {
                            tmpFile.delete()
                            targetFile.delete()
                            throw e
                        }

                        val shaHex = digest.digest().joinToString("") { "%02x".format(it) }
                        val resolvedMime = resolveDocumentMime(detectedKind, mime)
                        val resolvedName = ensureDocumentFileName(headerFileName, detectedKind)

                        HttpResponseData(
                            finalUrl = currentUrl,
                            statusCode = code,
                            contentType = resolvedMime,
                            binaryKind = detectedKind,
                            fileName = resolvedName,
                            nativeAbsPath = targetFile.absolutePath,
                            nativeRelPath = "inbox/${targetFile.name}",
                            byteLength = totalBytes,
                            sha256 = shaHex
                        )
                    } else {
                        val bodyOut = ByteArrayOutputStream(maxOf(headBytes.size, 16 * 1024))
                        if (headBytes.isNotEmpty()) {
                            bodyOut.write(headBytes)
                        }
                        var total = headBytes.size
                        if (!eofReached) {
                            while (true) {
                                if (shouldAbort()) throw Exception("已取消链接导入")
                                val n = stream.read(readBuf)
                                if (n <= 0) break
                                total += n
                                if (total > MAX_FETCH_BYTES) {
                                    throw Exception("网页内容超过 15 MB 上限")
                                }
                                bodyOut.write(readBuf, 0, n)
                            }
                        }
                        val effectiveCt = rawContentType.ifBlank { "text/html; charset=utf-8" }
                        val body = decodeHttpBytes(bodyOut.toByteArray(), effectiveCt)
                        HttpResponseData(
                            finalUrl = currentUrl,
                            statusCode = code,
                            contentType = effectiveCt,
                            body = body
                        )
                    }
                }
            } finally {
                activeConnRef?.compareAndSet(conn, null)
                conn.disconnect()
            }
        }

        throw Exception("链接重定向次数过多")
    }

    private fun detectHttpDocumentKind(
        headBytes: ByteArray,
        mime: String,
        fileName: String?,
        url: String
    ): String? {
        val normMime = mime.substringBefore(';').trim().lowercase()
        val normName = (fileName ?: extractFileNameFromUrl(url) ?: "")
            .lowercase()
            .trim()
            .replace(Regex("\\.\\d+$"), "")

        // Explicit HTML/SVG text responses: only override if magic bytes actually prove PDF/OLE2/DOCX/RTF
        val l1Kind = HtmlFileVault.detectFormatByL1(
            head = headBytes,
            mimeType = normMime.ifBlank { null },
            fileName = normName.ifBlank { null }
        )

        if (l1Kind == null) {
            return null
        }

        if (l1Kind == "pdf" || l1Kind == "docx") {
            return l1Kind
        }

        if (l1Kind == "doc") {
            // If server explicitly declared text/html and body looks like HTML, don't misclassify a .doc viewer page
            if ((normMime == "text/html" || normMime == "application/xhtml+xml") &&
                !looksLikeBinaryOleOrRtf(headBytes)
            ) {
                return "html"
            }
            return "doc"
        }

        // l1Kind == "html" (non-binary text)
        if (normMime == "application/octet-stream" && BLOCKED_BINARY_EXTENSIONS.any { normName.endsWith(it) }) {
            return null
        }

        return "html"
    }

    private fun looksLikeBinaryOleOrRtf(head: ByteArray): Boolean {
        if (head.size >= 8 &&
            head[0] == 0xD0.toByte() && head[1] == 0xCF.toByte() &&
            head[2] == 0x11.toByte() && head[3] == 0xE0.toByte() &&
            head[4] == 0xA1.toByte() && head[5] == 0xB1.toByte() &&
            head[6] == 0x1A.toByte() && head[7] == 0xE1.toByte()
        ) {
            return true
        }
        val ascii = String(head, 0, minOf(head.size, 32), Charsets.US_ASCII).trimStart()
        return ascii.startsWith("{\\rtf")
    }

    private fun isDirectDocumentUrl(url: String): Boolean {
        val path = try {
            Uri.parse(url).path?.lowercase() ?: ""
        } catch (_: Exception) {
            ""
        }
        return path.endsWith(".pdf") || path.endsWith(".doc") || path.endsWith(".docx")
    }

    private fun isDocumentExtension(name: String?): Boolean {
        if (name.isNullOrBlank()) return false
        val low = name.lowercase().trim().replace(Regex("\\.\\d+$"), "")
        return low.endsWith(".pdf") || low.endsWith(".doc") || low.endsWith(".docx")
    }

    private fun parseFileNameFromContentDisposition(header: String?): String? {
        if (header.isNullOrBlank()) return null
        val starMatch = Regex("filename\\*\\s*=\\s*(?:[a-zA-Z0-9_-]*'[^']*')?([^;\\r\\n]+)", RegexOption.IGNORE_CASE)
            .find(header)
        if (starMatch != null) {
            val raw = starMatch.groupValues[1].trim().trim('"', '\'')
            val decoded = try { Uri.decode(raw) } catch (_: Exception) { raw }
            if (decoded.isNotBlank()) return decoded
        }
        val plainMatch = Regex("filename\\s*=\\s*\"([^\"]+)\"|filename\\s*=\\s*([^;\\r\\n]+)", RegexOption.IGNORE_CASE)
            .find(header)
        if (plainMatch != null) {
            val raw = (plainMatch.groupValues[1].ifBlank { plainMatch.groupValues[2] }).trim().trim('"', '\'')
            val decoded = try { Uri.decode(raw) } catch (_: Exception) { raw }
            if (decoded.isNotBlank()) return decoded
        }
        return null
    }

    private fun extractFileNameFromUrl(url: String): String? {
        return try {
            val seg = Uri.parse(url).lastPathSegment?.let { Uri.decode(it) }?.trim()
            seg?.takeIf { it.isNotBlank() && it.contains('.') }
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveDocumentMime(kind: String, rawMime: String): String {
        val low = rawMime.substringBefore(';').trim().lowercase()
        return when (kind) {
            "pdf" -> "application/pdf"
            "doc" -> if (low == "application/rtf" || low == "text/rtf") low else "application/msword"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            else -> low.ifBlank { "text/html" }
        }
    }

    private fun ensureDocumentFileName(rawName: String?, kind: String): String {
        val ext = ".$kind"
        val cleaned = rawName?.trim()?.takeIf { it.isNotBlank() } ?: return "document$ext"
        return if (cleaned.lowercase().endsWith(ext)) cleaned else "$cleaned$ext"
    }

    private fun stripExtension(fileName: String?): String? {
        val clean = fileName?.trim()?.takeIf { it.isNotBlank() } ?: return null
        val dot = clean.lastIndexOf('.')
        return if (dot > 0) clean.substring(0, dot) else clean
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
     * Universal anti-bot / AI warning interstitial detector (safe for BOTH AI and non-AI pages).
     */
    private fun isChallengeOrInterstitial(html: String): Boolean {
        return html.contains("此应用是由其他用户创建的") ||
            html.contains("This app was created by another user", ignoreCase = true) ||
            html.contains("应用可能不安全") ||
            html.contains("Apps may not be safe", ignoreCase = true) ||
            html.contains("This artifact was created by a user", ignoreCase = true) ||
            html.contains("Anthropic does not endorse", ignoreCase = true) ||
            html.contains("cf-challenge") ||
            html.contains("challenge-platform") ||
            html.contains("Checking if the site connection is secure", ignoreCase = true)
    }

    /**
     * Strict AI host outer SPA shell detector (used ONLY for AI/artifact extraction so normal
     * Next.js / Remix / React Router websites can still be snapshotted cleanly).
     */
    private fun isAiWarningOrShell(html: String): Boolean {
        return isChallengeOrInterstitial(html) ||
            html.contains("AF_initDataCallback") ||
            html.contains("WIZ_global_data") ||
            html.contains("boq_assistant-bard-web-server") ||
            html.contains("id=\"__NEXT_DATA__\"") ||
            html.contains("self.__next_f.push(") ||
            html.contains("__reactRouterContext") ||
            html.contains("__remixContext")
    }

    private fun isCleanUserHtmlDocument(html: String): Boolean {
        if (html.length < 100) return false
        if (isAiWarningOrShell(html)) return false
        val lower = html.lowercase()
        return lower.contains("<!doctype html") ||
            (lower.contains("<html") && lower.contains("</html>")) ||
            (lower.contains("<svg") && lower.contains("</svg>"))
    }

    private fun isSubstantialArtifactHtml(html: String): Boolean {
        if (!looksLikeUsableHtml(html)) return false
        if (isAiWarningOrShell(html)) return false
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
     * responses cleanly via JSONTokener (supporting both \u003c and \x3c JS escapes, up to 256KB
     * enclosing string literals, and AF_initDataCallback data arrays).
     */
    private fun extractEmbeddedHtmlFromRawPage(rawBody: String): String? {
        if (rawBody.length < 200) return null
        var best: String? = null

        // 1. Direct AF_initDataCallback({..., data: [...]}) JSON block scan (fast path for Gemini SSR)
        if (rawBody.contains("AF_initDataCallback")) {
            val fromAf = extractFromAfInitDataCallbacks(rawBody)
            if (fromAf != null && isCleanUserHtmlDocument(fromAf)) {
                best = fromAf
            }
        }

        // 1b. Direct Next.js (__NEXT_DATA__ / __next_f), React Router / Remix (ChatGPT), and SPA initial state scan
        if (rawBody.contains("__NEXT_DATA__") ||
            rawBody.contains("__next_f.push") ||
            rawBody.contains("streamController.enqueue") ||
            rawBody.contains("__remixContext") ||
            rawBody.contains("__INITIAL_STATE__")
        ) {
            val fromSsr = extractFromNextAndRouterScripts(rawBody)
            if (fromSsr != null && isCleanUserHtmlDocument(fromSsr) && fromSsr.length > (best?.length ?: 120)) {
                best = fromSsr
            }
        }

        // 2. General enclosing JSON/JS string literal scan around <!doctype html / <html markers
        val markerRegex = Regex(
            "(?:\\\\*(?:u003c|x3c)|<)(?:!doctype\\s+html\\b|html\\b)",
            RegexOption.IGNORE_CASE
        )

        var hits = 0
        for (match in markerRegex.findAll(rawBody)) {
            if (hits >= 24) break
            val pos = match.range.first
            if (pos < 48) continue
            hits++

            val quoteInfo = findEnclosingQuoteStart(rawBody, pos, '"')
                ?: findEnclosingQuoteStart(rawBody, pos, '\'')
                ?: continue
            val (openQuote, quoteChar) = quoteInfo
            val closeQuote = findStringLiteralEnd(rawBody, openQuote, quoteChar)
            if (closeQuote <= pos || closeQuote - openQuote > 4 * 1024 * 1024) continue

            val rawLiteral = rawBody.substring(openQuote, closeQuote + 1)
            val decoded = decodeJsOrJsonStringLiteral(rawLiteral, quoteChar) ?: continue

            val candidate = unwrapJsonEmbeddedHtml(decoded, depth = 0) ?: continue
            if (isCleanUserHtmlDocument(candidate) && candidate.length > (best?.length ?: 120)) {
                best = candidate
            }
        }
        return best
    }

    private fun extractFromAfInitDataCallbacks(rawBody: String): String? {
        var best: String? = null
        var searchFrom = 0
        var blocks = 0
        while (blocks < 120) {
            val idx = rawBody.indexOf("AF_initDataCallback(", searchFrom)
            if (idx < 0) break
            blocks++
            searchFrom = idx + 20

            val scriptEnd = rawBody.indexOf("</script>", idx, ignoreCase = true)
            val blockEnd = if (scriptEnd > idx) scriptEnd else minOf(rawBody.length, idx + 512_000)
            if (blockEnd - idx < 160 || blockEnd - idx > 4 * 1024 * 1024) continue

            val dataKeyIdx = rawBody.indexOf("data:", idx)
            if (dataKeyIdx < 0 || dataKeyIdx >= blockEnd) continue

            var p = dataKeyIdx + 5
            while (p < blockEnd && rawBody[p].isWhitespace()) p++
            if (rawBody.regionMatches(p, "function", 0, 8)) {
                val retIdx = rawBody.indexOf("return", p)
                if (retIdx < 0 || retIdx >= blockEnd) continue
                p = retIdx + 6
                while (p < blockEnd && rawBody[p].isWhitespace()) p++
            }
            if (p >= blockEnd || (rawBody[p] != '[' && rawBody[p] != '{')) continue

            val slice = rawBody.substring(p, blockEnd)
            // Quick check before running JSONTokener
            if (!slice.contains("doctype", ignoreCase = true) &&
                !slice.contains("<html", ignoreCase = true) &&
                !slice.contains("u003c", ignoreCase = true) &&
                !slice.contains("x3c", ignoreCase = true)
            ) {
                continue
            }

            val parsed = try {
                JSONTokener(slice).nextValue()
            } catch (_: Exception) {
                null
            } ?: continue

            val candidate = unwrapJsonEmbeddedHtml(parsed, depth = 0) ?: continue
            if (isCleanUserHtmlDocument(candidate) && candidate.length > (best?.length ?: 120)) {
                best = candidate
            }
        }
        return best
    }

    /**
     * Fast Stage-1 SSR payload extractor for:
     * - Claude (`__NEXT_DATA__` and Next.js App Router `self.__next_f.push([1, "..."])` streams)
     * - ChatGPT (`window.__reactRouterContext.streamController.enqueue("...")` and `__remixContext`)
     * - Tencent Yuanbao (`window.__INITIAL_STATE__ = {...}`)
     */
    private fun extractFromNextAndRouterScripts(rawBody: String): String? {
        var best: String? = null

        fun consider(candidate: String?) {
            if (candidate != null && isCleanUserHtmlDocument(candidate) && candidate.length > (best?.length ?: 120)) {
                best = candidate
            }
        }

        // A. <script id="__NEXT_DATA__" ...>{...}</script>
        val nextDataAttr = Regex("id\\s*=\\s*[\"']__NEXT_DATA__[\"']", RegexOption.IGNORE_CASE).find(rawBody)
        if (nextDataAttr != null) {
            val gt = rawBody.indexOf('>', nextDataAttr.range.last)
            val end = if (gt > 0) rawBody.indexOf("</script>", gt, ignoreCase = true) else -1
            if (gt > 0 && end > gt + 20 && end - gt < 4 * 1024 * 1024) {
                val json = rawBody.substring(gt + 1, end).trim()
                if (json.startsWith("{")) {
                    val parsed = try { JSONTokener(json).nextValue() } catch (_: Exception) { null }
                    consider(unwrapJsonEmbeddedHtml(parsed, depth = 0))
                }
            }
        }

        // B. Next.js RSC flight chunks: self.__next_f.push([1, "..."]) (incl. T-prefixed raw multiline HTML chunks)
        if (rawBody.contains("__next_f.push(")) {
            val rscCombined = StringBuilder()
            var searchFrom = 0
            var chunks = 0
            while (chunks < 160) {
                val idx = rawBody.indexOf("__next_f.push(", searchFrom)
                if (idx < 0) break
                chunks++
                val startArr = idx + "__next_f.push(".length
                searchFrom = startArr
                val scriptEnd = rawBody.indexOf("</script>", startArr, ignoreCase = true)
                val limitEnd = if (scriptEnd > startArr) scriptEnd else minOf(rawBody.length, startArr + 512_000)
                if (limitEnd - startArr < 8 || limitEnd - startArr > 4 * 1024 * 1024) continue
                val parsed = try {
                    JSONTokener(rawBody.substring(startArr, limitEnd)).nextValue() as? JSONArray
                } catch (_: Exception) {
                    null
                } ?: continue
                if (parsed.length() >= 2 && parsed.optInt(0, -1) == 1) {
                    val chunkStr = parsed.optString(1, "")
                    if (chunkStr.isNotEmpty() && rscCombined.length + chunkStr.length <= 4 * 1024 * 1024) {
                        rscCombined.append(chunkStr)
                    }
                }
            }
            if (rscCombined.length >= 120) {
                val combinedStr = rscCombined.toString()
                consider(unwrapJsonEmbeddedHtml(combinedStr, depth = 0))
                // Scan RSC text records: `<hexId>:T<hexLen>,<rawPayload>` (used by Claude App Router for large artifacts)
                val rscTextRe = Regex("(?:^|\\n)[0-9a-fA-F]{1,8}:T([0-9a-fA-F]{2,8}),")
                for (m in rscTextRe.findAll(combinedStr)) {
                    val byteLen = m.groupValues[1].toIntOrNull(16) ?: continue
                    if (byteLen < 100 || byteLen > 4 * 1024 * 1024) continue
                    val startPos = m.range.last + 1
                    if (startPos >= combinedStr.length) continue
                    val approxEnd = minOf(combinedStr.length, startPos + byteLen)
                    val slice = combinedStr.substring(startPos, approxEnd)
                    val trimmedSlice = slice.trimStart()
                    val low = trimmedSlice.lowercase()
                    if (low.startsWith("<!doctype html") || low.startsWith("<html")) {
                        val closeIdx = low.lastIndexOf("</html>")
                        if (closeIdx > 0) {
                            consider(trimmedSlice.substring(0, closeIdx + 7))
                        }
                    } else if (low.startsWith("<svg")) {
                        val closeIdx = low.lastIndexOf("</svg>")
                        if (closeIdx > 0) {
                            consider(trimmedSlice.substring(0, closeIdx + 6))
                        }
                    } else {
                        consider(unwrapJsonEmbeddedHtml(slice, depth = 0))
                    }
                }
                for (line in combinedStr.lineSequence()) {
                    val colon = line.indexOf(':')
                    if (colon in 1..16 && colon + 1 < line.length) {
                        val payload = line.substring(colon + 1).trim()
                        if (payload.length >= 120 && (payload.startsWith("[") || payload.startsWith("{") || payload.startsWith("\""))) {
                            val parsed = try { JSONTokener(payload).nextValue() } catch (_: Exception) { null }
                            consider(unwrapJsonEmbeddedHtml(parsed, depth = 0))
                        }
                    }
                }
            }
        }

        // C. ChatGPT React Router v7 stream: concatenate multi-chunk streamController.enqueue("...") + parse lines
        if (rawBody.contains("streamController.enqueue(")) {
            val enqueueCombined = StringBuilder()
            var searchFrom = 0
            var calls = 0
            while (calls < 160) {
                val idx = rawBody.indexOf("streamController.enqueue(", searchFrom)
                if (idx < 0) break
                calls++
                var p = idx + "streamController.enqueue(".length
                while (p < rawBody.length && rawBody[p].isWhitespace()) p++
                searchFrom = p + 1
                if (p >= rawBody.length || (rawBody[p] != '"' && rawBody[p] != '\'')) continue
                val q = rawBody[p]
                val endQ = findStringLiteralEnd(rawBody, p, q)
                if (endQ <= p || endQ - p > 4 * 1024 * 1024) continue
                val decoded = decodeJsOrJsonStringLiteral(rawBody.substring(p, endQ + 1), q) ?: continue
                if (enqueueCombined.length + decoded.length <= 4 * 1024 * 1024) {
                    enqueueCombined.append(decoded)
                }
                consider(unwrapJsonEmbeddedHtml(decoded, depth = 0))
            }
            if (enqueueCombined.length >= 120) {
                val fullStream = enqueueCombined.toString()
                consider(unwrapJsonEmbeddedHtml(fullStream, depth = 0))
                for (line in fullStream.lineSequence()) {
                    val trimmedLine = line.trim()
                    if (trimmedLine.length < 120) continue
                    val startIdx = trimmedLine.indexOfFirst { it == '[' || it == '{' }
                    if (startIdx >= 0 && startIdx <= 16) {
                        val parsed = try { JSONTokener(trimmedLine.substring(startIdx)).nextValue() } catch (_: Exception) { null }
                        consider(unwrapJsonEmbeddedHtml(parsed, depth = 0))
                    }
                }
            }
        }

        // D. window.__INITIAL_STATE__ / window.__remixContext inline JSON objects (handles guard checks & JSON.parse("..."))
        for (marker in listOf("window.__INITIAL_STATE__", "window.__remixContext")) {
            var searchFrom = 0
            var attempts = 0
            while (attempts < 8) {
                val idx = rawBody.indexOf(marker, searchFrom)
                if (idx < 0) break
                attempts++
                searchFrom = idx + marker.length
                var p = searchFrom
                while (p < rawBody.length && rawBody[p].isWhitespace()) p++
                if (p >= rawBody.length || rawBody[p] != '=' || (p + 1 < rawBody.length && rawBody[p + 1] == '=')) {
                    continue
                }
                p++
                while (p < rawBody.length && rawBody[p].isWhitespace()) p++
                val scriptEnd = rawBody.indexOf("</script>", p, ignoreCase = true)
                val blockEnd = if (scriptEnd > p) scriptEnd else minOf(rawBody.length, p + 1_048_576)
                if (p >= blockEnd || blockEnd - p > 4 * 1024 * 1024) continue

                if (rawBody.regionMatches(p, "JSON.parse(", 0, 11)) {
                    var qs = p + 11
                    while (qs < blockEnd && rawBody[qs].isWhitespace()) qs++
                    if (qs < blockEnd && (rawBody[qs] == '"' || rawBody[qs] == '\'')) {
                        val q = rawBody[qs]
                        val qe = findStringLiteralEnd(rawBody, qs, q)
                        if (qe > qs && qe < blockEnd) {
                            val decoded = decodeJsOrJsonStringLiteral(rawBody.substring(qs, qe + 1), q)
                            if (decoded != null) {
                                consider(unwrapJsonEmbeddedHtml(decoded, depth = 0))
                            }
                        }
                    }
                } else if (rawBody[p] == '{' || rawBody[p] == '[') {
                    val parsed = try { JSONTokener(rawBody.substring(p, blockEnd)).nextValue() } catch (_: Exception) { null }
                    consider(unwrapJsonEmbeddedHtml(parsed, depth = 0))
                }
            }
        }

        return best
    }

    private fun findEnclosingQuoteStart(src: String, pos: Int, targetQuote: Char): Pair<Int, Char>? {
        val minIdx = maxOf(0, pos - 262_144)
        var i = pos - 1
        while (i >= minIdx) {
            if (src[i] == targetQuote) {
                var backslashes = 0
                var k = i - 1
                while (k >= 0 && src[k] == '\\') {
                    backslashes++
                    k--
                }
                if (backslashes % 2 == 0) {
                    return i to targetQuote
                }
            }
            i--
        }
        return null
    }

    private fun findStringLiteralEnd(src: String, openQuoteIdx: Int, quoteChar: Char): Int {
        var i = openQuoteIdx + 1
        var escaped = false
        while (i < src.length) {
            val ch = src[i]
            if (escaped) {
                escaped = false
            } else if (ch == '\\') {
                escaped = true
            } else if (ch == quoteChar) {
                return i
            }
            i++
        }
        return -1
    }

    /**
     * Decodes a JSON ("...") or JS ('...') string literal strictly, translating single-level
     * JS \xHH escapes into \u00HH only outside already-escaped backslashes before JSONTokener.
     */
    private fun decodeJsOrJsonStringLiteral(literal: String, quoteChar: Char): String? {
        if (literal.length < 2) return null
        val inner = literal.substring(1, literal.length - 1)
        val hasHexEscape = inner.contains("\\x")
        if (quoteChar == '"' && !hasHexEscape) {
            return try {
                JSONTokener(literal).nextValue() as? String
            } catch (_: Exception) {
                null
            }
        }

        val sb = StringBuilder(inner.length + 16)
        sb.append('"')
        var i = 0
        while (i < inner.length) {
            val c = inner[i]
            if (c == '\\' && i + 1 < inner.length) {
                val next = inner[i + 1]
                if (next == 'x' && i + 3 < inner.length &&
                    isHexDigit(inner[i + 2]) && isHexDigit(inner[i + 3])
                ) {
                    sb.append("\\u00").append(inner[i + 2]).append(inner[i + 3])
                    i += 4
                    continue
                }
                if (next == '\'') {
                    sb.append('\'')
                    i += 2
                    continue
                }
                sb.append('\\').append(next)
                i += 2
                continue
            }
            if (c == '"' && quoteChar == '\'') {
                sb.append("\\\"")
            } else {
                sb.append(c)
            }
            i++
        }
        sb.append('"')
        return try {
            JSONTokener(sb.toString()).nextValue() as? String
        } catch (_: Exception) {
            null
        }
    }

    private fun isHexDigit(c: Char): Boolean {
        return (c in '0'..'9') || (c in 'a'..'f') || (c in 'A'..'F')
    }

    /**
     * Recursively unwraps JSON-in-JSON strings (e.g. Gemini AF_initDataCallback / wrb.fr,
     * ChatGPT 5000-entry turbo-stream arrays, Claude RSC, Yuanbao JSON) and Markdown ```html
     * fences strictly via JSONTokener — using a 25k node-visit budget instead of a tiny array cap.
     */
    private fun unwrapJsonEmbeddedHtml(
        value: Any?,
        depth: Int,
        budget: IntArray = intArrayOf(25_000)
    ): String? {
        if (depth > 14 || value == null || budget[0] <= 0) return null
        budget[0]--
        when (value) {
            is String -> {
                val trimmed = value.trim()
                if (trimmed.length < 100) return null
                val lower = trimmed.lowercase()
                if (((lower.startsWith("<!doctype html") || lower.startsWith("<html")) && lower.contains("</html>")) ||
                    (lower.startsWith("<svg") && lower.contains("</svg>"))
                ) {
                    return trimmed
                }
                // Match ALL fenced blocks in order to preserve fence pairing across preceding ```python/```css/```js blocks
                if (trimmed.contains("```")) {
                    val fencedRegex = Regex("```([a-zA-Z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*?)```")
                    var bestFenced: String? = null
                    for (m in fencedRegex.findAll(trimmed)) {
                        val lang = m.groupValues[1].trim().lowercase()
                        if (lang.isNotEmpty() && lang != "html" && lang != "htm" && lang != "xhtml" && lang != "svg") {
                            continue
                        }
                        val inner = m.groupValues[2].trim()
                        val innerLow = inner.lowercase()
                        val isFullDoc = (innerLow.startsWith("<!doctype html") || innerLow.startsWith("<html")) && innerLow.contains("</html>")
                        val isFullSvg = innerLow.startsWith("<svg") && innerLow.contains("</svg>")
                        if ((isFullDoc || isFullSvg) && isCleanUserHtmlDocument(inner) && inner.length >= (bestFenced?.length ?: 100)) {
                            bestFenced = inner
                        }
                    }
                    if (bestFenced != null) {
                        return bestFenced
                    }
                }
                if ((trimmed.startsWith("[") || trimmed.startsWith("{") || trimmed.startsWith("\"")) &&
                    trimmed.length < 4 * 1024 * 1024 &&
                    (lower.contains("doctype html") || lower.contains("<html") || lower.contains("<svg") || lower.contains("u003c") || lower.contains("x3c"))
                ) {
                    val parsed = try {
                        JSONTokener(trimmed).nextValue()
                    } catch (_: Exception) {
                        null
                    }
                    if (parsed != null && parsed != value) {
                        return unwrapJsonEmbeddedHtml(parsed, depth + 1, budget)
                    }
                }
                return null
            }

            is JSONArray -> {
                var best: String? = null
                val limit = minOf(value.length(), 8_000)
                for (i in 0 until limit) {
                    if (budget[0] <= 0) break
                    val elem = value.opt(i) ?: continue
                    if (elem is String && elem.length < 100) continue
                    if (elem is Number || elem is Boolean) continue
                    val found = unwrapJsonEmbeddedHtml(elem, depth + 1, budget)
                    if (found != null && found.length >= (best?.length ?: 0)) {
                        best = found
                    }
                }
                return best
            }

            is JSONObject -> {
                var best: String? = null
                val keys = value.keys()
                var count = 0
                while (keys.hasNext() && count < 400 && budget[0] > 0) {
                    count++
                    val elem = value.opt(keys.next()) ?: continue
                    if (elem is String && elem.length < 100) continue
                    if (elem is Number || elem is Boolean) continue
                    val found = unwrapJsonEmbeddedHtml(elem, depth + 1, budget)
                    if (found != null && found.length >= (best?.length ?: 0)) {
                        best = found
                    }
                }
                return best
            }

            else -> return null
        }
    }

    private fun shouldBlockSubresource(request: WebResourceRequest): Boolean {
        if (request.isForMainFrame) return false
        if (!request.method.equals("GET", ignoreCase = true)) return false

        val uri = request.url ?: return false
        val host = uri.host?.lowercase() ?: ""
        val path = uri.path?.lowercase() ?: ""
        val accept = request.requestHeaders?.entries
            ?.firstOrNull { it.key.equals("Accept", ignoreCase = true) }
            ?.value?.lowercase() ?: ""

        if (accept.startsWith("text/html")) return false
        if (ARTIFACT_IFRAME_HOST_HINTS.any { host == it || host.endsWith(".$it") }) {
            // Never block artifact iframe documents or scripts, only images/fonts/media inside them
            return accept.startsWith("image/") && !accept.startsWith("image/svg") ||
                accept.startsWith("video/") ||
                accept.startsWith("audio/") ||
                BLOCKED_SUBRESOURCE_EXTENSIONS.any { path.endsWith(it) }
        }

        if (host == "play.google.com" && path.startsWith("/log")) return true
        if (BLOCKED_TELEMETRY_HOSTS.any { host == it || host.endsWith(".$it") }) return true
        if (host == "www.gstatic.com" && path.startsWith("/og/")) return true

        if ((accept.startsWith("image/") && !accept.startsWith("image/svg")) ||
            accept.startsWith("video/") ||
            accept.startsWith("audio/")
        ) {
            return true
        }

        return BLOCKED_SUBRESOURCE_EXTENSIONS.any { path.endsWith(it) }
    }

    private fun emptyOkResponse(): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "utf-8",
            200,
            "OK",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0))
        )
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun extractViaOffscreenWebView(
        job: InFlightJob,
        activityRef: WeakReference<Activity>?,
        appContext: Context,
        targetUrl: String,
        httpFallbackRef: AtomicReference<HttpResponseData?>,
        embeddedFallbackRef: AtomicReference<String?>,
        httpStageLatch: CountDownLatch?
    ) {
        val localFinished = AtomicBoolean(false)
        val fallbackStarted = AtomicBoolean(false)
        val observedArtifactFrames = Collections.synchronizedList(ArrayList<String>())
        val attemptedIframeUrls = Collections.synchronizedSet(HashSet<String>())
        val latestSnapshot = AtomicReference<FetchResult?>(null)
        val capturedByHook = AtomicReference<FetchResult?>(null)
        val subframeDocCapturedAtMs = AtomicLong(0L)
        val currentLoadedUrl = AtomicReference(targetUrl)

        mainHandler.post {
            if (!isJobActive(job)) return@post

            var webView: WebView? = null
            var attachedParent: ViewGroup? = null
            var pollRunnable: Runnable? = null
            var kickPollRunnable: Runnable? = null
            var subframeGraceRunnable: Runnable? = null
            var timeoutRunnable: Runnable? = null

            fun cleanupOnUi() {
                pollRunnable?.let { mainHandler.removeCallbacks(it) }
                kickPollRunnable?.let { mainHandler.removeCallbacks(it) }
                subframeGraceRunnable?.let { mainHandler.removeCallbacks(it) }
                timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
                val wv = webView ?: return
                webView = null
                try {
                    wv.stopLoading()
                    wv.setDownloadListener(null)
                    wv.webViewClient = WebViewClient()
                    attachedParent?.removeView(wv)
                    attachedParent = null
                    wv.destroy()
                } catch (e: Exception) {
                    Log.w(TAG, "WebView cleanup warning: ${e.message}")
                }
            }

            fun finishBranchSuccess(result: FetchResult) {
                if (!localFinished.compareAndSet(false, true)) return
                mainHandler.post { cleanupOnUi() }
                if (Looper.myLooper() == Looper.getMainLooper() && result.kind == "html" && result.sha256.isNullOrBlank()) {
                    netExecutor.execute {
                        completeJobSuccess(job, ensureHtmlMetrics(result))
                    }
                } else {
                    completeJobSuccess(job, result)
                }
            }

            fun finishBranchError(message: String) {
                if (!localFinished.compareAndSet(false, true)) return
                mainHandler.post { cleanupOnUi() }
                completeJobError(job, message)
            }

            val teardownHook: () -> Unit = {
                localFinished.set(true)
                mainHandler.post { cleanupOnUi() }
            }
            // Register teardown hook atomically under job.lock BEFORE allocating/attaching WebView
            // so a concurrent Branch A finish or cancelAllActive() can never orphan a WebView.
            if (!registerCancelHookIfActive(job, teardownHook)) {
                return@post
            }

            fun tryResolveWithFallbacks(loginWallDetected: Boolean, challengeWallDetected: Boolean = false) {
                if (localFinished.get() || !isJobActive(job) || !fallbackStarted.compareAndSet(false, true)) return
                val hookBest = capturedByHook.get()
                if (hookBest != null && isCleanUserHtmlDocument(hookBest.html)) {
                    finishBranchSuccess(hookBest)
                    return
                }

                val iframeCandidates = synchronized(observedArtifactFrames) {
                    observedArtifactFrames.toList().reversed()
                }
                val referer = currentLoadedUrl.get()
                val isAiHost = isAiOrDynamicHost(Uri.parse(referer).host ?: "")

                netExecutor.execute {
                    if (localFinished.get() || !isJobActive(job)) return@execute

                    for (iframeCandidate in iframeCandidates) {
                        if (localFinished.get() || !isJobActive(job)) return@execute
                        if (!attemptedIframeUrls.add(iframeCandidate)) continue
                        try {
                            val sub = fetchViaHttpWithFallback(
                                appContext = appContext,
                                url = iframeCandidate,
                                useWebViewCookies = true,
                                referer = referer,
                                shouldAbort = { localFinished.get() || !isJobActive(job) }
                            )
                            if (sub.binaryKind != null) {
                                finishBranchSuccess(
                                    FetchResult(
                                        kind = sub.binaryKind,
                                        html = "",
                                        title = stripExtension(sub.fileName),
                                        fileName = sub.fileName,
                                        mimeType = sub.contentType,
                                        finalUrl = sub.finalUrl,
                                        sourceKind = "http-binary",
                                        nativeAbsPath = sub.nativeAbsPath,
                                        nativeRelPath = sub.nativeRelPath,
                                        byteLength = sub.byteLength,
                                        sha256 = sub.sha256
                                    )
                                )
                                return@execute
                            }
                            if (isSubstantialArtifactHtml(sub.body)) {
                                finishBranchSuccess(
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

                    // Wait briefly for parallel Branch A (HTTP + AF_initDataCallback) before concluding failure
                    if (httpStageLatch != null) {
                        try {
                            httpStageLatch.await(5_000L, TimeUnit.MILLISECONDS)
                        } catch (_: InterruptedException) {
                            Thread.currentThread().interrupt()
                        }
                        if (localFinished.get() || !isJobActive(job)) return@execute
                    }

                    val embeddedFallback = embeddedFallbackRef.get()
                    if (!embeddedFallback.isNullOrBlank() && isCleanUserHtmlDocument(embeddedFallback)) {
                        finishBranchSuccess(
                            FetchResult(
                                html = embeddedFallback,
                                title = extractHtmlTitle(embeddedFallback),
                                finalUrl = referer,
                                sourceKind = "embedded-json"
                            )
                        )
                        return@execute
                    }

                    if (challengeWallDetected) {
                        finishBranchError("该分享链接受站点人机验证限制，无法自动抓取。可在原应用中复制 HTML 代码后一键粘贴导入。")
                        return@execute
                    }

                    if (loginWallDetected) {
                        finishBranchError("该链接需要登录才能访问。请在原应用开启「公开分享」再试，或直接复制 HTML 代码粘贴导入。")
                        return@execute
                    }

                    val snap = latestSnapshot.get()
                    val snapBlocked = if (isAiHost) {
                        snap != null && isAiWarningOrShell(snap.html)
                    } else {
                        snap != null && isChallengeOrInterstitial(snap.html)
                    }
                    if (snap != null && looksLikeUsableHtml(snap.html) && !snapBlocked) {
                        finishBranchSuccess(snap)
                        return@execute
                    }

                    val httpFallback = httpFallbackRef.get()
                    if (!isAiHost && httpFallback != null && looksLikeUsableHtml(httpFallback.body)) {
                        val prepared = ensureBaseHref(httpFallback.body, httpFallback.finalUrl)
                        finishBranchSuccess(
                            FetchResult(
                                html = prepared,
                                title = extractHtmlTitle(prepared),
                                finalUrl = httpFallback.finalUrl,
                                sourceKind = "http-fallback"
                            )
                        )
                        return@execute
                    }

                    finishBranchError("未能从该分享链接中提取到 HTML（页面可能受安全提示、登录或网络限制）。可尝试复制 HTML 代码后一键粘贴导入。")
                }
            }

            try {
                val safeActivity = activityRef?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }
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
                    loadsImagesAutomatically = false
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

                // Inject document-start capture + MutationObserver auto-clicker across ALL frames
                if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
                    WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                ) {
                    try {
                        WebViewCompat.addWebMessageListener(
                            wv,
                            "__hvNative",
                            setOf("*")
                        ) { _, message, sourceOrigin, isMainFrame, _ ->
                            if (localFinished.get() || !isJobActive(job)) return@addWebMessageListener
                            val data = message.data ?: return@addWebMessageListener
                            try {
                                val obj = JSONObject(data)
                                val kind = obj.optString("kind")
                                val html = obj.optString("html")
                                val title = obj.optString("title").takeIf { it.isNotBlank() }
                                if (html.isNotBlank() && isCleanUserHtmlDocument(html)) {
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
                                    // give subframe-doc a brief 250ms grace window in case raw hook arrives simultaneously.
                                    if (kind == "srcdoc" || kind == "postmessage" || kind == "xhr" || kind == "blob" || kind == "docwrite") {
                                        finishBranchSuccess(result)
                                    } else if (kind == "subframe-doc") {
                                        if (subframeDocCapturedAtMs.compareAndSet(0L, System.currentTimeMillis())) {
                                            val graceTask = Runnable {
                                                if (!localFinished.get() && isJobActive(job)) {
                                                    val best = capturedByHook.get()
                                                    if (best != null && isCleanUserHtmlDocument(best.html)) {
                                                        finishBranchSuccess(best)
                                                    }
                                                }
                                            }
                                            subframeGraceRunnable = graceTask
                                            mainHandler.postDelayed(graceTask, SUBFRAME_GRACE_MS)
                                        }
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
                        if (localFinished.get() || !isJobActive(job) || webView == null) return

                        val hookBest = capturedByHook.get()
                        val elapsedMs = System.currentTimeMillis() - startedAt
                        if (hookBest != null && isCleanUserHtmlDocument(hookBest.html)) {
                            val subTs = subframeDocCapturedAtMs.get()
                            val graceElapsed = subTs > 0L && (System.currentTimeMillis() - subTs) >= SUBFRAME_GRACE_MS
                            if (hookBest.sourceKind != "hook-subframe-doc" || graceElapsed) {
                                finishBranchSuccess(hookBest)
                                return
                            }
                        }

                        val skipJson = synchronized(attemptedIframeUrls) {
                            JSONArray(attemptedIframeUrls.toList()).toString()
                        }
                        val js = "window.__hvSkipUrls = $skipJson; window.__hvElapsedMs = $elapsedMs;\n$DOM_EXTRACTION_JS"
                        wv.evaluateJavascript(js) { rawJson ->
                            if (localFinished.get() || !isJobActive(job)) return@evaluateJavascript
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
                                        if (extracted.isNotBlank() && !isAiWarningOrShell(extracted)) {
                                            finishBranchSuccess(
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
                                            finishBranchSuccess(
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
                                                if (localFinished.get() || !isJobActive(job)) return@execute
                                                try {
                                                    val sub = fetchViaHttpWithFallback(
                                                        appContext = appContext,
                                                        url = iframeUrl,
                                                        useWebViewCookies = true,
                                                        referer = finalUrl,
                                                        shouldAbort = { localFinished.get() || !isJobActive(job) }
                                                    )
                                                    if (sub.binaryKind != null) {
                                                        finishBranchSuccess(
                                                            FetchResult(
                                                                kind = sub.binaryKind,
                                                                html = "",
                                                                title = stripExtension(sub.fileName),
                                                                fileName = sub.fileName,
                                                                mimeType = sub.contentType,
                                                                finalUrl = sub.finalUrl,
                                                                sourceKind = "http-binary",
                                                                nativeAbsPath = sub.nativeAbsPath,
                                                                nativeRelPath = sub.nativeRelPath,
                                                                byteLength = sub.byteLength,
                                                                sha256 = sub.sha256
                                                            )
                                                        )
                                                        return@execute
                                                    }
                                                    if (isSubstantialArtifactHtml(sub.body)) {
                                                        finishBranchSuccess(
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
                                                if (!localFinished.get() && isJobActive(job)) {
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

                                    "challenge-wall" -> {
                                        tryResolveWithFallbacks(loginWallDetected = false, challengeWallDetected = true)
                                        return@evaluateJavascript
                                    }

                                    "snapshot" -> {
                                        val html = obj.optString("html")
                                        val textLen = obj.optInt("textLen", 0)
                                        val isAiHost = obj.optBoolean("isAiHost", false)
                                        val blocked = if (isAiHost) isAiWarningOrShell(html) else isChallengeOrInterstitial(html)
                                        if (html.isNotBlank() && !blocked) {
                                            latestSnapshot.set(
                                                FetchResult(
                                                    html = ensureBaseHref(html, finalUrl),
                                                    title = pageTitle ?: extractHtmlTitle(html),
                                                    finalUrl = finalUrl,
                                                    sourceKind = "dom-snapshot"
                                                )
                                            )
                                        }
                                        if (!isAiHost) {
                                            if (textLen >= 160 && kotlin.math.abs(textLen - lastSnapshotLen) < 30) {
                                                snapshotStableTicks++
                                            } else {
                                                snapshotStableTicks = 0
                                                lastSnapshotLen = textLen
                                            }
                                            val elapsed = System.currentTimeMillis() - startedAt
                                            if (snapshotStableTicks >= 2 && elapsed >= 400L) {
                                                val snap = latestSnapshot.get()
                                                if (snap != null) {
                                                    finishBranchSuccess(snap)
                                                    return@evaluateJavascript
                                                }
                                            }
                                        }
                                    }
                                }
                            } catch (e: Exception) {
                                Log.w(TAG, "DOM probe parse error: ${e.message}")
                            }
                            if (!localFinished.get() && isJobActive(job)) {
                                mainHandler.postDelayed(selfTask, POLL_INTERVAL_MS)
                            }
                        }
                    }
                }
                pollRunnable = probeTask

                fun ensurePollingStarted(delayMs: Long) {
                    if (pollStarted || localFinished.get() || !isJobActive(job)) return
                    pollStarted = true
                    mainHandler.postDelayed(probeTask, delayMs)
                }

                wv.setDownloadListener { downloadUrl, _, contentDisposition, mimetype, _ ->
                    if (localFinished.get() || !isJobActive(job) || downloadUrl.isNullOrBlank()) {
                        return@setDownloadListener
                    }
                    val scheme = try { Uri.parse(downloadUrl).scheme?.lowercase() } catch (_: Exception) { null }
                    if (scheme != "http" && scheme != "https") return@setDownloadListener

                    val dispName = parseFileNameFromContentDisposition(contentDisposition)
                        ?: extractFileNameFromUrl(downloadUrl)
                    val mimeLow = mimetype?.substringBefore(';')?.trim()?.lowercase() ?: ""
                    val looksLikeDoc = mimeLow == "application/pdf" ||
                        mimeLow == "application/msword" ||
                        mimeLow == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
                        mimeLow == "application/octet-stream" ||
                        mimeLow.isBlank() ||
                        isDocumentExtension(dispName) ||
                        isDirectDocumentUrl(downloadUrl)
                    if (!looksLikeDoc) return@setDownloadListener

                    val referer = currentLoadedUrl.get()
                    val dlConnRef = AtomicReference<HttpURLConnection?>(null)
                    if (!registerCancelHookIfActive(job) {
                            try { dlConnRef.getAndSet(null)?.disconnect() } catch (_: Exception) {}
                        }
                    ) {
                        return@setDownloadListener
                    }
                    netExecutor.execute {
                        if (localFinished.get() || !isJobActive(job)) return@execute
                        try {
                            val dlResp = fetchViaHttpWithFallback(
                                appContext = appContext,
                                url = downloadUrl,
                                useWebViewCookies = true,
                                referer = referer,
                                activeConnRef = dlConnRef,
                                shouldAbort = { localFinished.get() || !isJobActive(job) }
                            )
                            if (dlResp.binaryKind != null) {
                                finishBranchSuccess(
                                    FetchResult(
                                        kind = dlResp.binaryKind,
                                        html = "",
                                        title = stripExtension(dlResp.fileName),
                                        fileName = dlResp.fileName,
                                        mimeType = dlResp.contentType,
                                        finalUrl = dlResp.finalUrl,
                                        sourceKind = "http-binary",
                                        nativeAbsPath = dlResp.nativeAbsPath,
                                        nativeRelPath = dlResp.nativeRelPath,
                                        byteLength = dlResp.byteLength,
                                        sha256 = dlResp.sha256
                                    )
                                )
                            }
                        } catch (e: BlockedMediaException) {
                            finishBranchError(e.message ?: "该链接指向不支持的文件类型，无法导入")
                        } catch (e: Exception) {
                            Log.w(TAG, "WebView download listener fetch failed ($downloadUrl): ${e.message}")
                        } finally {
                            dlConnRef.set(null)
                        }
                    }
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
                            if (shouldBlockSubresource(request)) {
                                return emptyOkResponse()
                            }
                            val reqUrl = request.url?.toString() ?: ""
                            val host = request.url?.host?.lowercase() ?: ""
                            val path = request.url?.path?.lowercase() ?: ""
                            val accept = request.requestHeaders?.entries
                                ?.firstOrNull { it.key.equals("Accept", ignoreCase = true) }
                                ?.value?.lowercase() ?: ""
                            val isImageOrMedia = accept.startsWith("image/") ||
                                (host.startsWith("lh") && host.endsWith("googleusercontent.com"))
                            val isStaticAsset = path.endsWith(".js") || path.endsWith(".css") ||
                                BLOCKED_SUBRESOURCE_EXTENSIONS.any { path.endsWith(it) }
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
                        ensurePollingStarted(0L)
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
                mainHandler.postDelayed(kickTask, 300L)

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
     * Injected BEFORE any page script runs (in BOTH main frame AND cross-origin artifact subframes)
     * via WebViewCompat.addDocumentStartJavaScript.
     * - Captures standalone HTML via XHR/fetch (incl. streaming readyState=3), postMessage /
     *   MessagePort, iframe.srcdoc + setAttribute('srcdoc'), document.write/writeln, Blob URLs,
     *   and fast DOMContentLoaded/MutationObserver subframe capture.
     * - Runs a zero-delay MutationObserver auto-clicker for Gemini's third-party app warning modal.
     */
    private val DOCUMENT_START_HOOK_JS = """
        (function() {
          if (window.__hvHookInstalled) return;
          window.__hvHookInstalled = true;

          var hostNow = String(location.hostname || '').toLowerCase();
          var aiHosts = [
            'gemini.google.com','g.co','bard.google.com','claude.ai','claude.site','claudeusercontent.com',
            'chatgpt.com','chat.openai.com','oaiusercontent.com','chat.deepseek.com','kimi.moonshot.cn','kimi.com',
            'doubao.com','tongyi.aliyun.com','qianwen.com','yuanbao.tencent.com','yb.tencent.com','yuanbao.qq.com','hunyuan.tencent.com',
            'yiyan.baidu.com','poe.com','perplexity.ai','codepen.io','jsfiddle.net',
            'stackblitz.com','codesandbox.io','v0.dev','bolt.new'
          ];
          var isAiHost = aiHosts.some(function(h){ return hostNow === h || hostNow.endsWith('.' + h); });

          function isShell(s) {
            return s.indexOf('AF_initDataCallback') !== -1 ||
              s.indexOf('WIZ_global_data') !== -1 ||
              s.indexOf('boq_assistant-bard-web-server') !== -1 ||
              s.indexOf('id="__NEXT_DATA__"') !== -1 ||
              s.indexOf('self.__next_f.push(') !== -1 ||
              s.indexOf('__reactRouterContext') !== -1 ||
              s.indexOf('__remixContext') !== -1 ||
              s.indexOf('cf-challenge') !== -1 ||
              s.indexOf('challenge-platform') !== -1 ||
              s.indexOf('此应用是由其他用户创建的') !== -1 ||
              s.indexOf('This app was created by another user') !== -1 ||
              s.indexOf('This artifact was created by a user') !== -1 ||
              s.indexOf('Anthropic does not endorse') !== -1 ||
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

          function findBestFencedHtml(str) {
            if (str.indexOf('```') === -1) return null;
            var re = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
            var best = null;
            var m;
            while ((m = re.exec(str)) !== null) {
              var lang = String(m[1] || '').trim().toLowerCase();
              if (lang && lang !== 'html' && lang !== 'htm' && lang !== 'xhtml' && lang !== 'svg') continue;
              var inner = m[2] ? m[2].trim() : '';
              if (inner.length >= 120 && isStandaloneHtml(inner) && (!best || inner.length >= best.length)) {
                best = inner;
              }
            }
            return best;
          }

          function scanValueBest(val, depth, state) {
            if (depth > 16 || val == null || state.budget <= 0) return;
            state.budget--;
            if (typeof val === 'string') {
              if (val.length < 120) return;
              if (isStandaloneHtml(val)) {
                var t = val.trim();
                if (!state.best || t.length >= state.best.length) state.best = t;
                return;
              }
              var fenced = findBestFencedHtml(val);
              if (fenced) {
                if (!state.best || fenced.length >= state.best.length) state.best = fenced;
                return;
              }
              if ((val.charAt(0) === '[' || val.charAt(0) === '{' || val.charAt(0) === '"') &&
                  val.length < 4000000 &&
                  (/doctype\s+html|<html|<svg|u003c!doctype|u003chtml|u003csvg/i.test(val))) {
                try {
                  scanValueBest(JSON.parse(val), depth + 1, state);
                } catch (_) {}
              }
              return;
            }
            if (Array.isArray(val)) {
              for (var i = 0; i < val.length && i < 8000 && state.budget > 0; i++) {
                var el = val[i];
                if (el == null || typeof el === 'number' || typeof el === 'boolean') continue;
                if (typeof el === 'string' && el.length < 120) continue;
                scanValueBest(el, depth + 1, state);
              }
              return;
            }
            if (typeof val === 'object') {
              var keys = Object.keys(val);
              for (var j = 0; j < keys.length && j < 400 && state.budget > 0; j++) {
                try {
                  var prop = val[keys[j]];
                  if (prop == null || typeof prop === 'number' || typeof prop === 'boolean') continue;
                  if (typeof prop === 'string' && prop.length < 120) continue;
                  scanValueBest(prop, depth + 1, state);
                } catch (_) {}
              }
            }
          }

          function scanValue(val, kind, depth) {
            var state = { best: null, budget: 25000 };
            scanValueBest(val, depth || 0, state);
            if (state.best) report(state.best, kind);
          }

          function scanRawNetworkText(text, kind) {
            if (typeof text !== 'string' || text.length < 160 || text.length > 6000000) return;
            if (!(/doctype\s+html|<html|<svg|u003c!doctype|u003chtml|u003csvg/i.test(text))) return;
            var cleaned = text.replace(/^\)\]\}'\s*/, '').trim();
            var state = { best: null, budget: 25000 };
            // 1. Try whole-document JSON parse first (handles standard & multi-line JSON from Yuanbao, ChatGPT, Claude)
            if (cleaned.charAt(0) === '{' || cleaned.charAt(0) === '[') {
              try {
                scanValueBest(JSON.parse(cleaned), 0, state);
                if (state.best) report(state.best, kind);
                return;
              } catch (_) {}
            }
            // 2. Fallback: line-by-line JSON & SSE `data: {...}` streams (Gemini batchexecute / streaming APIs)
            var lines = cleaned.split(/\r?\n/);
            for (var i = 0; i < lines.length && state.budget > 0; i++) {
              var line = lines[i].trim();
              if (line.indexOf('data:') === 0) line = line.slice(5).trim();
              if (line.length < 120) continue;
              if (line.charAt(0) === '[' || line.charAt(0) === '{') {
                try { scanValueBest(JSON.parse(line), 0, state); } catch (_) {}
              }
            }
            if (state.best) report(state.best, kind);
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

          // 2. Hook iframe.srcdoc setter AND Element.prototype.setAttribute('srcdoc', ...)
          //    Coerces TrustedHTML objects (used by Gemini) via String(v) for 0ms capture.
          function coerceTrustedStr(v) {
            if (typeof v === 'string') return v;
            if (v != null && typeof v.toString === 'function') return String(v);
            return '';
          }

          try {
            var desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
            if (desc && desc.set) {
              Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
                configurable: true,
                get: desc.get,
                set: function(v) {
                  try {
                    var str = coerceTrustedStr(v);
                    if (str.length >= 120) report(str, 'srcdoc');
                  } catch (_) {}
                  return desc.set.call(this, v);
                }
              });
            }
          } catch (_) {}

          try {
            var origSetAttr = Element.prototype.setAttribute;
            Element.prototype.setAttribute = function(name, value) {
              try {
                if (typeof name === 'string' && name.toLowerCase() === 'srcdoc') {
                  var str = coerceTrustedStr(value);
                  if (str.length >= 120) report(str, 'srcdoc');
                }
              } catch (_) {}
              return origSetAttr.apply(this, arguments);
            };
          } catch (_) {}

          // 3. Hook XMLHttpRequest (streaming readyState=3 + complete readyState=4) & fetch
          try {
            var origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.send = function() {
              var lastScanTs = 0;
              var lastScanLen = 0;
              this.addEventListener('readystatechange', function() {
                try {
                  if (this.readyState !== 3 && this.readyState !== 4) return;
                  if (this.responseType && this.responseType !== '' && this.responseType !== 'text') return;
                  var txt = this.responseText;
                  if (typeof txt !== 'string' || txt.length < 160) return;
                  var now = Date.now();
                  if (this.readyState === 3 && (now - lastScanTs < 150 || txt.length - lastScanLen < 512)) return;
                  lastScanTs = now;
                  lastScanLen = txt.length;
                  scanRawNetworkText(txt, 'xhr');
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
                    if (!ct || /json|text|javascript|event-stream/i.test(ct)) {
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

          // 5. Inside ANY subframe: listen to incoming postMessage, hook document.write/writeln,
          //    and fast-capture rendered DOM inside artifact subframes via MutationObserver.
          var isSubframe = false;
          try { isSubframe = window !== window.top; } catch (_) { isSubframe = true; }

          if (isSubframe) {
            try {
              window.addEventListener('message', function(ev) {
                try { scanValue(ev.data, 'postmessage', 0); } catch (_) {}
              }, true);
            } catch (_) {}

            try {
              var docWriteBuf = '';
              var origOpen = Document.prototype.open;
              var origWrite = Document.prototype.write;
              var origWriteln = Document.prototype.writeln;
              var origClose = Document.prototype.close;

              Document.prototype.open = function() {
                docWriteBuf = '';
                return origOpen.apply(this, arguments);
              };
              Document.prototype.write = function() {
                try {
                  for (var i = 0; i < arguments.length; i++) {
                    var chunk = String(arguments[i] || '');
                    if (docWriteBuf.length + chunk.length <= 4000000) docWriteBuf += chunk;
                  }
                  if (/<\/html>/i.test(docWriteBuf)) report(docWriteBuf, 'docwrite');
                } catch (_) {}
                return origWrite.apply(this, arguments);
              };
              Document.prototype.writeln = function() {
                try {
                  for (var i = 0; i < arguments.length; i++) {
                    var chunk = String(arguments[i] || '') + '\n';
                    if (docWriteBuf.length + chunk.length <= 4000000) docWriteBuf += chunk;
                  }
                  if (/<\/html>/i.test(docWriteBuf)) report(docWriteBuf, 'docwrite');
                } catch (_) {}
                return origWriteln.apply(this, arguments);
              };
              Document.prototype.close = function() {
                try {
                  if (docWriteBuf.length >= 120) report(docWriteBuf, 'docwrite');
                } catch (_) {}
                return origClose.apply(this, arguments);
              };
            } catch (_) {}

            try {
              var hrefLow = String(location.href || '').toLowerCase();
              var isArtifactFrame =
                /(?:^|\.)(?:usercontent\.goog|claudeusercontent\.com|oaiusercontent\.com|cdpn\.io|csb\.app|webcontainer\.io)$/.test(hostNow) ||
                hrefLow.indexOf('about:srcdoc') === 0 ||
                hrefLow.indexOf('blob:') === 0;
              if (isArtifactFrame) {
                var subTimer = null;
                var checkSubframeDom = function() {
                  try {
                    if (!document.documentElement || !document.body) return;
                    var bodyText = (document.body.innerText || '').trim();
                    var hasRichEl = !!document.querySelector('canvas,svg,table,button,input,h1,h2,p,section,main');
                    if (bodyText.length >= 40 || hasRichEl) {
                      report('<!DOCTYPE html>\n' + document.documentElement.outerHTML, 'subframe-doc');
                    }
                  } catch (_) {}
                };
                var scheduleSubCheck = function(delay) {
                  if (subTimer) clearTimeout(subTimer);
                  subTimer = setTimeout(checkSubframeDom, delay);
                };
                document.addEventListener('DOMContentLoaded', function() {
                  scheduleSubCheck(100);
                  try {
                    if (document.body && typeof MutationObserver === 'function') {
                      var subMo = new MutationObserver(function() {
                        if (window.__hvCapturedHtml) { subMo.disconnect(); return; }
                        scheduleSubCheck(140);
                      });
                      subMo.observe(document.body, { childList: true, subtree: true });
                    }
                  } catch (_) {}
                });
                window.addEventListener('load', function() { scheduleSubCheck(80); });
                setTimeout(checkSubframeDom, 500);
              }
            } catch (_) {}
          }

          // 6. Main frame on AI hosts: zero-delay MutationObserver auto-clicker with strict per-platform rules
          //    (never clicks "打开应用" on Yuanbao banners or triggers external Universal Link redirects)
          if (!isSubframe && isAiHost) {
            try {
              var interstitialRules = [
                {
                  check: function(t) {
                    return t.indexOf('此应用是由其他用户创建的') !== -1 ||
                      t.indexOf('This app was created by another user') !== -1 ||
                      t.indexOf('应用可能不安全') !== -1 ||
                      t.indexOf('Apps may not be safe') !== -1;
                  },
                  btnRe: /^(?:继续|Continue|Proceed|打开应用|Open app|Run|运行|続行|계속|Continuer|Weiter)$/i
                },
                {
                  check: function(t) {
                    return t.indexOf('This artifact was created by a user') !== -1 ||
                      t.indexOf('Anthropic does not endorse') !== -1 ||
                      t.indexOf('not created by Anthropic') !== -1;
                  },
                  btnRe: /^(?:Continue|Proceed|Continue to artifact|View artifact|Open artifact|Accept & continue)$/i
                },
                {
                  check: function(t) {
                    return t.indexOf('在元宝中打开') !== -1 || t.indexOf('打开腾讯元宝') !== -1;
                  },
                  btnRe: /^(?:留在网页|网页版查看|继续浏览|继续访问|继续查看)$/i
                },
                {
                  check: function(t) {
                    return t.indexOf('Stay logged out') !== -1 || t.indexOf('保持注销状态') !== -1;
                  },
                  btnRe: /^(?:Stay logged out|保持注销状态)$/i
                }
              ];
              var clickTimer = null;
              var autoObserver = null;

              var collectBtns = function(root, out) {
                if (!root || !root.querySelectorAll) return;
                var found = root.querySelectorAll('button, [role="button"], a[role="button"]');
                for (var i = 0; i < found.length; i++) out.push(found[i]);
                var all = root.querySelectorAll('*');
                for (var j = 0; j < all.length; j++) {
                  if (all[j].shadowRoot) collectBtns(all[j].shadowRoot, out);
                }
              };

              var fireClick = function(el) {
                try { el.focus(); } catch (_) {}
                try { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); } catch (_) {}
                try { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); } catch (_) {}
                try { el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true })); } catch (_) {}
                try { el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true })); } catch (_) {}
                try { el.click(); } catch (_) {}
              };

              var tryAutoDismiss = function() {
                if (window.__hvCapturedHtml) {
                  if (autoObserver) { autoObserver.disconnect(); autoObserver = null; }
                  return;
                }
                var clicks = Number(window.__hvContinueClicks || 0);
                if (clicks >= 4) {
                  if (autoObserver) { autoObserver.disconnect(); autoObserver = null; }
                  return;
                }
                if (!document.body) return;
                var bodyTxt = document.body.innerText || '';
                var matchedRule = null;
                for (var r = 0; r < interstitialRules.length; r++) {
                  if (interstitialRules[r].check(bodyTxt)) {
                    matchedRule = interstitialRules[r];
                    break;
                  }
                }
                if (!matchedRule) return;

                var nowTs = Date.now();
                var lastTs = Number(window.__hvLastContinueTs || 0);
                if (nowTs - lastTs < 800) return;

                var btns = [];
                collectBtns(document, btns);
                for (var b = 0; b < btns.length; b++) {
                  var el = btns[b];
                  if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
                  if (el.offsetWidth <= 0 && el.offsetHeight <= 0) continue;
                  var txt = String(el.innerText || el.textContent || '').trim();
                  var aria = String(el.getAttribute('aria-label') || '').trim();
                  if (matchedRule.btnRe.test(txt) || matchedRule.btnRe.test(aria)) {
                    window.__hvContinueClicks = clicks + 1;
                    window.__hvLastContinueTs = nowTs;
                    fireClick(el);
                    return;
                  }
                }
              };

              var installAutoObserver = function() {
                if (autoObserver || typeof MutationObserver !== 'function') return;
                var target = document.documentElement || document.body;
                if (!target) return;
                autoObserver = new MutationObserver(function() {
                  if (clickTimer) return;
                  clickTimer = setTimeout(function() {
                    clickTimer = null;
                    tryAutoDismiss();
                  }, 50);
                });
                autoObserver.observe(target, { childList: true, subtree: true });
                tryAutoDismiss();
              };

              if (document.documentElement) {
                installAutoObserver();
              } else {
                document.addEventListener('DOMContentLoaded', installAutoObserver, { once: true });
              }
            } catch (_) {}
          }
        })();
    """.trimIndent()

    /**
     * Runs inside the main frame of the offscreen WebView to:
     * 0) Return any HTML already captured by the document-start hook
     * 1) Auto-click Gemini's "此应用是由其他用户创建的 / Continue" warning modal (backup to MutationObserver)
     * 2) Extract sandboxed HTML artifact iframes (srcdoc, blob:, data:text/html, visible same-origin, artifact src)
     * 3) Extract full HTML/SVG code blocks on AI share pages (and click "代码/Code" tab if needed after 2.5s)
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
              'gemini.google.com','g.co','bard.google.com','claude.ai','claude.site','claudeusercontent.com',
              'chatgpt.com','chat.openai.com','oaiusercontent.com','chat.deepseek.com','kimi.moonshot.cn','kimi.com',
              'doubao.com','tongyi.aliyun.com','qianwen.com','yuanbao.tencent.com','yb.tencent.com','yuanbao.qq.com','hunyuan.tencent.com',
              'yiyan.baidu.com','poe.com','perplexity.ai','codepen.io','jsfiddle.net',
              'stackblitz.com','codesandbox.io','v0.dev','bolt.new'
            ];
            var isAiHost = aiHosts.some(function(h){ return host === h || host.endsWith('.' + h); });

            var bodyTextNow = (document.body && document.body.innerText) ? document.body.innerText : '';
            var hasCfInterstitial =
              !!document.querySelector('#challenge-running, #cf-challenge-running, #challenge-stage') ||
              (/(?:just a moment|请稍候)/i.test(title) &&
                !!document.documentElement &&
                (document.documentElement.innerHTML.indexOf('challenge-platform') !== -1 ||
                  document.documentElement.innerHTML.indexOf('challenges.cloudflare.com') !== -1)) ||
              (!!document.querySelector('iframe[src*="challenges.cloudflare.com"]') &&
                bodyTextNow.trim().length < 300 &&
                !document.querySelector('pre code, iframe[srcdoc], .cm-content'));
            if (hasCfInterstitial) {
              return JSON.stringify({ status: 'challenge-wall', finalUrl: href, title: title });
            }

            if (
              host === 'accounts.google.com' ||
              host === 'consent.google.com' ||
              (isAiHost && /^\/(?:ServiceLogin|signin|login|auth\/login)(?:\/|$)/i.test(pathname))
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

            // Backup check for AI host warning & soft-wall dialogs (strictly guarded by isAiHost + per-platform rules)
            if (isAiHost) {
              var domRules = [
                {
                  blocking: true,
                  check: function(t) {
                    return t.indexOf('此应用是由其他用户创建的') !== -1 ||
                      t.indexOf('This app was created by another user') !== -1 ||
                      t.indexOf('应用可能不安全') !== -1 ||
                      t.indexOf('Apps may not be safe') !== -1;
                  },
                  btnRe: /^(?:继续|Continue|Proceed|打开应用|Open app|Run|运行|続行|계속|Continuer|Weiter)$/i
                },
                {
                  blocking: true,
                  check: function(t) {
                    return t.indexOf('This artifact was created by a user') !== -1 ||
                      t.indexOf('Anthropic does not endorse') !== -1 ||
                      t.indexOf('not created by Anthropic') !== -1;
                  },
                  btnRe: /^(?:Continue|Proceed|Continue to artifact|View artifact|Open artifact|Accept & continue)$/i
                },
                {
                  blocking: false,
                  check: function(t) {
                    return t.indexOf('在元宝中打开') !== -1 || t.indexOf('打开腾讯元宝') !== -1;
                  },
                  btnRe: /^(?:留在网页|网页版查看|继续浏览|继续访问|继续查看)$/i
                },
                {
                  blocking: false,
                  check: function(t) {
                    return t.indexOf('Stay logged out') !== -1 || t.indexOf('保持注销状态') !== -1;
                  },
                  btnRe: /^(?:Stay logged out|保持注销状态)$/i
                }
              ];
              var activeRule = null;
              for (var r = 0; r < domRules.length; r++) {
                if (domRules[r].check(bodyTextNow)) {
                  activeRule = domRules[r];
                  break;
                }
              }
              if (activeRule) {
                var btns = [];
                collectAll(document, 'button, [role="button"], a[role="button"]', btns);
                var continueBtn = null;
                for (var b = 0; b < btns.length; b++) {
                  var el = btns[b];
                  if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
                  if (el.offsetWidth <= 0 && el.offsetHeight <= 0) continue;
                  var txt = String(el.innerText || el.textContent || '').trim();
                  var aria = String(el.getAttribute('aria-label') || '').trim();
                  if (activeRule.btnRe.test(txt) || activeRule.btnRe.test(aria)) {
                    continueBtn = el;
                    break;
                  }
                }
                if (continueBtn) {
                  var nowTs = Date.now();
                  var clickCount = Number(window.__hvContinueClicks || 0);
                  var lastClickTs = Number(window.__hvLastContinueTs || 0);
                  if (clickCount < 4 && (nowTs - lastClickTs) >= 800) {
                    window.__hvContinueClicks = clickCount + 1;
                    window.__hvLastContinueTs = nowTs;
                    clickEl(continueBtn);
                  }
                  if (activeRule.blocking && (clickCount < 4 || (nowTs - lastClickTs) < 1200)) {
                    return JSON.stringify({ status: 'pending', finalUrl: href, title: title });
                  }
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
            var artifactHints = ['scf.usercontent.goog','usercontent.goog','frame.claudeusercontent.com','claudeusercontent.com','web-sandbox.oaiusercontent.com','oaiusercontent.com','cdpn.io','csb.app','stackblitz','webcontainer','sandbox','artifact','preview','canvas'];
            if (isAiHost) {
              artifactHints.push('myqcloud.com', 'qcloudcdn.com');
            }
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

            // Priority 3: On AI share hosts, look for a rendered COMPLETE HTML/SVG code block (incl. CodeMirror & Monaco editors)
            if (isAiHost) {
              var bestCode = '';
              function considerCodeText(raw) {
                var txt = String(raw || '').trim();
                if (txt.length < 80 || txt.length < bestCode.length) return;
                var isCompleteHtml = (/^<!doctype\s+html\b/i.test(txt) || /^<html\b/i.test(txt)) && /<\/html>/i.test(txt);
                var isCompleteSvg = /^<svg\b/i.test(txt) && /<\/svg>\s*$/i.test(txt);
                if (isCompleteHtml || isCompleteSvg) {
                  bestCode = txt;
                }
              }

              var codeEls = [];
              collectAll(document, 'pre code, code, textarea', codeEls);
              for (var c = 0; c < codeEls.length; c++) {
                considerCodeText(codeEls[c].value != null ? codeEls[c].value : codeEls[c].textContent);
              }
              var preEls = [];
              collectAll(document, 'pre', preEls);
              for (var pIdx = 0; pIdx < preEls.length; pIdx++) {
                if (preEls[pIdx].querySelector('code')) continue;
                considerCodeText(preEls[pIdx].textContent);
              }
              var cmEls = [];
              collectAll(document, '.cm-content', cmEls);
              for (var cm = 0; cm < cmEls.length; cm++) {
                var cmLines = cmEls[cm].querySelectorAll('.cm-line');
                if (cmLines.length > 0) {
                  var joinedCm = [];
                  for (var li = 0; li < cmLines.length; li++) joinedCm.push(cmLines[li].textContent || '');
                  considerCodeText(joinedCm.join('\n'));
                } else {
                  considerCodeText(cmEls[cm].textContent);
                }
              }
              var monacoEls = [];
              collectAll(document, '.monaco-editor .view-lines', monacoEls);
              for (var mo = 0; mo < monacoEls.length; mo++) {
                var viewLines = Array.prototype.slice.call(monacoEls[mo].querySelectorAll('.view-line'));
                viewLines.sort(function(a, b) {
                  return (parseFloat(a.style && a.style.top) || 0) - (parseFloat(b.style && b.style.top) || 0);
                });
                var joinedMo = [];
                for (var ml = 0; ml < viewLines.length; ml++) {
                  joinedMo.push(String(viewLines[ml].textContent || '').replace(/\u00A0/g, ' '));
                }
                considerCodeText(joinedMo.join('\n'));
              }

              if (bestCode) {
                return JSON.stringify({ status: 'code-html', html: bestCode, title: title, finalUrl: href });
              }

              // If nothing captured after 2.2s on Gemini/ChatGPT/Claude/Yuanbao share page, prefer clicking inactive Code tab first, then Preview/Artifact
              if (elapsedMs >= 2200 && !window.__hvClickedCodeTab) {
                window.__hvClickedCodeTab = true;
                var tabBtns = [];
                collectAll(document, 'button, [role="tab"], [role="button"]', tabBtns);
                var codeOnlyRe = /^(?:代码|查看代码|展开代码|源码|Code|View code|Source)$/i;
                var previewFallbackRe = /^(?:预览|运行|Preview|View artifact|Open artifact)$/i;
                var pickedCodeBtn = null;
                var pickedPreviewBtn = null;
                for (var t = 0; t < tabBtns.length; t++) {
                  var tb = tabBtns[t];
                  if (tb.disabled || tb.getAttribute('aria-disabled') === 'true') continue;
                  if (tb.getAttribute('aria-selected') === 'true' || tb.getAttribute('data-state') === 'active') continue;
                  if (tb.offsetWidth <= 0 && tb.offsetHeight <= 0) continue;
                  var label = String(tb.innerText || tb.textContent || tb.getAttribute('aria-label') || '').trim();
                  if (!pickedCodeBtn && codeOnlyRe.test(label)) {
                    pickedCodeBtn = tb;
                  } else if (!pickedPreviewBtn && previewFallbackRe.test(label)) {
                    pickedPreviewBtn = tb;
                  }
                }
                if (pickedCodeBtn) {
                  clickEl(pickedCodeBtn);
                } else if (pickedPreviewBtn) {
                  clickEl(pickedPreviewBtn);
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
