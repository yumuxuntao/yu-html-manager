package com.htmlvault.app

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import androidx.core.content.IntentCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.ZipFile

/**
 * Thread-safe persistent vault for incoming Android intents & saved HTML blobs.
 *
 * Neon review constraints:
 * - Single queueLock serializes ALL pending_queue.json & isJsReady reads/writes.
 * - Zero encoding or MHTML/HTML text sniffing in Kotlin (single TS pipeline in src/core/html/).
 * - Only L0 (MIME/extension blacklist) and L1 (first 8KB binary magic/NUL check) run natively.
 */
class HtmlFileVault private constructor(private val appContext: Context) {

    private val vaultRoot = File(appContext.filesDir, "html_vault")
    private val inboxDir = File(vaultRoot, "inbox")
    private val docsDir = File(vaultRoot, "docs")
    private val queueFile = File(vaultRoot, "pending_queue.json")

    private val ioThreadSeq = AtomicInteger(1)
    private val ioExecutor = Executors.newFixedThreadPool(2) { runnable ->
        Thread(runnable, "hv-vault-io-${ioThreadSeq.getAndIncrement()}").apply { isDaemon = true }
    }

    fun submitIo(block: () -> Unit) {
        ioExecutor.execute(block)
    }

    fun createInboxBinaryFile(captureId: String): File {
        val safeId = captureId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .ifBlank { UUID.randomUUID().toString() }
        inboxDir.mkdirs()
        return File(inboxDir, "$safeId.raw")
    }

    private val queueLock = Any()
    private var isJsReady = false
    private var liveListener: ((JSObject) -> Unit)? = null

    init {
        inboxDir.mkdirs()
        docsDir.mkdirs()
        pruneStaleTempFilesAsync()
    }

    private fun pruneStaleTempFilesAsync() {
        ioExecutor.execute {
            val cutoff = System.currentTimeMillis() - STALE_TEMP_AGE_MS
            try {
                // 1. Prune expired share copies in cacheDir/share/
                val shareDir = File(appContext.cacheDir, "share")
                if (shareDir.isDirectory) {
                    shareDir.listFiles()?.forEach { file ->
                        if (file.isFile && file.lastModified() in 1L until cutoff) {
                            file.delete()
                        }
                    }
                }

                // 2. Snapshot active inbox references under queueLock, then delete orphaned stale files outside lock
                val activeNames = HashSet<String>()
                synchronized(queueLock) {
                    val queue = readQueueLocked()
                    for (i in 0 until queue.length()) {
                        val item = queue.optJSONObject(i) ?: continue
                        val id = item.optString("captureId")
                        if (id.isNotBlank()) {
                            activeNames.add("$id.raw")
                            activeNames.add("$id.raw.tmp")
                        }
                        val relPath = item.optString("nativeRelPath")
                        if (relPath.startsWith("inbox/")) {
                            val name = File(relPath).name
                            if (name.isNotBlank()) {
                                activeNames.add(name)
                                activeNames.add("$name.tmp")
                            }
                        }
                    }
                }

                inboxDir.listFiles()?.forEach { file ->
                    if (!file.isFile) return@forEach
                    val name = file.name
                    val isInboxArtifact = name.endsWith(".raw") || name.endsWith(".raw.tmp")
                    if (isInboxArtifact && !activeNames.contains(name) && file.lastModified() in 1L until cutoff) {
                        file.delete()
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed pruning stale temp files: ${e.message}")
            }
        }
    }

    fun setLiveListener(listener: ((JSObject) -> Unit)?) {
        synchronized(queueLock) {
            liveListener = listener
            if (listener == null) {
                isJsReady = false
            }
        }
    }

    fun markReadyAndDrain(): JSArray {
        synchronized(queueLock) {
            isJsReady = true
            val arr = readQueueLocked()
            val out = JSArray()
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                out.put(jsonToJsObject(item))
            }
            return out
        }
    }

    fun peekPendingIfReady(): List<JSObject> {
        synchronized(queueLock) {
            if (!isJsReady) return emptyList()
            val arr = readQueueLocked()
            val out = ArrayList<JSObject>(arr.length())
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                out.add(jsonToJsObject(item))
            }
            return out
        }
    }

    fun readVaultFileBase64(path: String): String {
        val target = resolveInsideVault(path)
            ?: throw FileNotFoundException("Vault file outside root or invalid path")
        val targetCanonical = target.canonicalPath
        val inboxPrefix = inboxDir.canonicalPath + File.separator
        val docsPrefix = docsDir.canonicalPath + File.separator
        if (!targetCanonical.startsWith(inboxPrefix) && !targetCanonical.startsWith(docsPrefix)) {
            throw FileNotFoundException("Base64 fallback restricted to inbox/ and docs/")
        }
        if (!target.exists() || !target.isFile) {
            throw FileNotFoundException("Vault file not found")
        }
        if (target.length() > MAX_BASE64_FALLBACK_BYTES) {
            throw IllegalStateException("Vault file exceeds base64 fallback size limit")
        }
        return Base64.encodeToString(target.readBytes(), Base64.NO_WRAP)
    }

    fun ackIncoming(ids: Set<String>) {
        if (ids.isEmpty()) return
        val inboxPathsToDelete = ArrayList<String>()
        synchronized(queueLock) {
            val current = readQueueLocked()
            val kept = JSONArray()
            for (i in 0 until current.length()) {
                val item = current.optJSONObject(i) ?: continue
                val id = item.optString("captureId")
                if (ids.contains(id)) {
                    val relPath = item.optString("nativeRelPath")
                    if (relPath.startsWith("inbox/") && !relPath.contains("..")) {
                        inboxPathsToDelete.add(relPath)
                    } else if (id.isNotBlank() && !id.contains('/') && !id.contains('\\') && !id.contains("..")) {
                        inboxPathsToDelete.add("inbox/$id.raw")
                    }
                } else {
                    kept.put(item)
                }
            }
            writeQueueLocked(kept)
        }
        for (relPath in inboxPathsToDelete) {
            deleteVaultPath(relPath)
            deleteVaultPath("$relPath.tmp")
        }
    }

    fun captureIntentAsync(
        intent: Intent,
        activityReferrer: String?,
        isNewIntent: Boolean,
        activity: Activity? = null,
        previousReferrer: String? = null
    ) {
        val actionRaw = intent.action ?: return
        val normalizedAction = when (actionRaw) {
            Intent.ACTION_VIEW -> "VIEW"
            Intent.ACTION_SEND -> "SEND"
            Intent.ACTION_SEND_MULTIPLE -> "SEND_MULTIPLE"
            else -> return
        }

        val mimeType = intent.type?.lowercase()
        val extraReferrerUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_REFERRER, Uri::class.java)
        val extraReferrerName = intent.getStringExtra(Intent.EXTRA_REFERRER_NAME)
        val (referrerPkg, referrerConf) = resolveReferrer(
            extraReferrerUri,
            extraReferrerName,
            activityReferrer,
            isNewIntent,
            previousReferrer
        )

        val extraTitle = intent.getStringExtra(Intent.EXTRA_TITLE)
        val extraSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
        val extraTextRaw = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        val extraHtmlRaw = intent.getStringExtra(Intent.EXTRA_HTML_TEXT)
        val clip = intent.clipData
        val clipLabel = clip?.description?.label?.toString()
        var clipPlain: String? = null
        var clipHtml: String? = null
        if (clip != null && clip.itemCount > 0) {
            val firstItem = clip.getItemAt(0)
            clipPlain = firstItem?.text?.toString()
            clipHtml = firstItem?.htmlText
        }

        val (streamUris, webUrls) = collectCategorizedUris(intent)
        val resolver = appContext.contentResolver

        // Best-effort persistable read permission for cloud/DocumentsProvider URIs
        if ((intent.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            for (uri in streamUris) {
                try {
                    resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (_: SecurityException) {
                    // Transient grant only — immediate IO copy below handles it.
                }
            }
        }

        val resolvedTitle = extraTitle ?: extraSubject ?: clipLabel
        val plainRawHtml = pickRawHtmlText(extraTextRaw, clipPlain)
        val plainSharedUrl = if (plainRawHtml == null) {
            webUrls.firstOrNull() ?: extractFirstHttpUrl(extraTextRaw, clipPlain)
        } else {
            null
        }
        // Only treat EXTRA_HTML_TEXT / clipHtml as raw HTML if it's not a trivial rich-text link wrapper
        val htmlExtraRaw = if (plainRawHtml == null && plainSharedUrl == null) {
            pickRawHtmlText(extraHtmlRaw, clipHtml)
        } else if (plainRawHtml == null && plainSharedUrl != null) {
            pickSubstantialRichHtml(plainSharedUrl, extraHtmlRaw, clipHtml)
        } else {
            null
        }
        val rawHtmlCandidate = plainRawHtml ?: htmlExtraRaw
        val sharedWebUrl = if (rawHtmlCandidate == null) {
            plainSharedUrl ?: extractFirstHttpUrl(extraHtmlRaw, clipHtml)
        } else {
            null
        }
        val bestSharedText = rawHtmlCandidate ?: pickBestSharedHtmlText(extraTextRaw, extraHtmlRaw, clipPlain, clipHtml)

        // Zero-delay speculative pre-fetch: start fetching shared web URLs IMMEDIATELY on intent arrival
        // in parallel with Capacitor/React cold boot and queue persistence (saves 300-700ms).
        val shouldSpeculativePrefetch = !sharedWebUrl.isNullOrBlank() &&
            rawHtmlCandidate == null &&
            (streamUris.isEmpty() || (normalizedAction == "SEND" && mimeType?.startsWith("text/") == true))
        if (shouldSpeculativePrefetch && sharedWebUrl != null) {
            HtmlUrlFetcher.prefetch(
                activity = activity,
                appContext = appContext,
                rawUrl = sharedWebUrl
            )
        }

        ioExecutor.execute {
            // Android 10+ ShareSheet often attaches a preview image thumbnail URI in clipData alongside a text/* URL share.
            // Filter out L0-blacklisted media URIs on IO thread when we have a shared text/URL payload.
            val effectiveStreamUris = if (normalizedAction == "SEND" &&
                (mimeType?.startsWith("text/") == true) &&
                (!sharedWebUrl.isNullOrBlank() || !rawHtmlCandidate.isNullOrBlank())
            ) {
                streamUris.filterNot { uri ->
                    val uMime = safeGetMimeType(resolver, uri)
                    val uName = queryDisplayName(resolver, uri) ?: uri.path
                    isBlacklistedByL0(uMime, uName)
                }
            } else {
                streamUris
            }

            if (effectiveStreamUris.isNotEmpty()) {
                if (shouldSpeculativePrefetch && sharedWebUrl != null) {
                    HtmlUrlFetcher.cancelPrefetchIfUnclaimed(sharedWebUrl)
                }
                for (uri in effectiveStreamUris) {
                    val effectiveMime = resolveEffectiveMimeType(mimeType, resolver, uri)
                    captureStreamUri(
                        resolver = resolver,
                        uri = uri,
                        action = normalizedAction,
                        mimeType = effectiveMime,
                        referrerPkg = referrerPkg,
                        referrerConf = referrerConf,
                        extraTitle = resolvedTitle,
                        extraSubject = extraSubject,
                        extraText = truncateText(extraTextRaw, MAX_PREVIEW_CHARS),
                        extraHtmlText = truncateText(extraHtmlRaw, MAX_PREVIEW_CHARS)
                    )
                }
            } else if (!sharedWebUrl.isNullOrBlank()) {
                captureSharedUrl(
                    action = normalizedAction,
                    sharedUrl = sharedWebUrl,
                    referrerPkg = referrerPkg,
                    referrerConf = referrerConf,
                    extraTitle = resolvedTitle,
                    extraSubject = extraSubject,
                    extraText = truncateText(extraTextRaw ?: clipPlain, MAX_PREVIEW_CHARS),
                    extraHtmlText = truncateText(extraHtmlRaw ?: clipHtml, MAX_PREVIEW_CHARS)
                )
            } else if (!bestSharedText.isNullOrBlank()) {
                captureTextPayload(
                    action = normalizedAction,
                    mimeType = mimeType ?: "text/plain",
                    fullText = bestSharedText,
                    referrerPkg = referrerPkg,
                    referrerConf = referrerConf,
                    extraTitle = resolvedTitle,
                    extraSubject = extraSubject,
                    extraText = truncateText(extraTextRaw ?: clipPlain, MAX_PREVIEW_CHARS),
                    extraHtmlText = truncateText(extraHtmlRaw ?: clipHtml, MAX_PREVIEW_CHARS)
                )
            }
        }
    }

    private fun captureStreamUri(
        resolver: ContentResolver,
        uri: Uri,
        action: String,
        mimeType: String?,
        referrerPkg: String?,
        referrerConf: String,
        extraTitle: String?,
        extraSubject: String?,
        extraText: String?,
        extraHtmlText: String?
    ) {
        val captureId = UUID.randomUUID().toString()
        val displayName = queryDisplayName(resolver, uri) ?: uri.lastPathSegment?.let { Uri.decode(it) }
        val receivedAt = System.currentTimeMillis()

        fun emitRejected(verdict: String, byteLength: Long = 0L) {
            enqueueEnvelope(
                buildEnvelope(
                    captureId = captureId,
                    receivedAt = receivedAt,
                    action = action,
                    nativeAbsPath = null,
                    nativeRelPath = null,
                    byteLength = byteLength,
                    sha256 = null,
                    mimeType = mimeType,
                    displayName = displayName,
                    originalUri = uri.toString(),
                    uriAuthority = uri.authority,
                    uriPath = uri.path,
                    referrerPkg = referrerPkg,
                    referrerConf = referrerConf,
                    extraTitle = extraTitle,
                    extraSubject = extraSubject,
                    extraText = extraText,
                    extraHtmlText = extraHtmlText,
                    sniffVerdict = verdict
                )
            )
        }

        // L0: fast MIME & extension blacklist before opening stream
        if (isBlacklistedByL0(mimeType, displayName ?: uri.path)) {
            emitRejected("non-html")
            return
        }

        val tmpFile = File(inboxDir, "$captureId.raw.tmp")
        val targetFile = File(inboxDir, "$captureId.raw")

        try {
            val stream: InputStream? = resolver.openInputStream(uri)
            if (stream == null) {
                Log.w(TAG, "Null InputStream for URI: $uri")
                emitRejected("read-error")
                return
            }

            val digest = MessageDigest.getInstance("SHA-256")
            val headBuf = ByteArrayOutputStream(SNIFF_HEAD_BYTES)
            var totalBytes = 0L
            var verdict = "ok"
            var detectedFormat: String? = null
            val sniffName = displayName ?: uri.path

            stream.use { input ->
                FileOutputStream(tmpFile).use { output ->
                    val buf = ByteArray(COPY_BUFFER_BYTES)
                    while (true) {
                        val read = input.read(buf)
                        if (read == -1) break
                        if (read == 0) continue

                        totalBytes += read
                        if (totalBytes > MAX_FILE_BYTES) {
                            verdict = "too-large"
                            break
                        }

                        if (headBuf.size() < SNIFF_HEAD_BYTES) {
                            val need = SNIFF_HEAD_BYTES - headBuf.size()
                            headBuf.write(buf, 0, minOf(read, need))
                            if (headBuf.size() >= SNIFF_HEAD_BYTES) {
                                val fmt = detectFormatByL1(headBuf.toByteArray(), mimeType, sniffName)
                                if (fmt == null) {
                                    verdict = "non-html"
                                    break
                                }
                                detectedFormat = fmt
                            }
                        }

                        digest.update(buf, 0, read)
                        output.write(buf, 0, read)
                    }
                }
            }

            if (verdict == "ok" && detectedFormat == null) {
                if (headBuf.size() > 0) {
                    val fmt = detectFormatByL1(headBuf.toByteArray(), mimeType, sniffName)
                    if (fmt == null) {
                        verdict = "non-html"
                    } else {
                        detectedFormat = fmt
                    }
                } else {
                    detectedFormat = "html"
                }
            }

            if (verdict == "ok" && detectedFormat == FORMAT_ZIP_PENDING) {
                if (inspectZipForDocx(tmpFile)) {
                    detectedFormat = "docx"
                } else {
                    verdict = "non-html"
                }
            }

            if (verdict != "ok") {
                tmpFile.delete()
                emitRejected(verdict, totalBytes)
                return
            }

            if (!tmpFile.renameTo(targetFile)) {
                tmpFile.copyTo(targetFile, overwrite = true)
                tmpFile.delete()
            }

            val shaHex = digest.digest().joinToString("") { "%02x".format(it) }
            enqueueEnvelope(
                buildEnvelope(
                    captureId = captureId,
                    receivedAt = receivedAt,
                    action = action,
                    nativeAbsPath = targetFile.absolutePath,
                    nativeRelPath = "inbox/$captureId.raw",
                    byteLength = totalBytes,
                    sha256 = shaHex,
                    mimeType = mimeType,
                    displayName = displayName,
                    originalUri = uri.toString(),
                    uriAuthority = uri.authority,
                    uriPath = uri.path,
                    referrerPkg = referrerPkg,
                    referrerConf = referrerConf,
                    extraTitle = extraTitle,
                    extraSubject = extraSubject,
                    extraText = extraText,
                    extraHtmlText = extraHtmlText,
                    sniffVerdict = "ok",
                    detectedFormat = detectedFormat ?: "html"
                )
            )
        } catch (e: SecurityException) {
            tmpFile.delete()
            Log.w(TAG, "Permission denied reading URI ($uri): ${e.message}")
            emitRejected("read-error")
        } catch (e: FileNotFoundException) {
            tmpFile.delete()
            Log.w(TAG, "File not found for URI ($uri): ${e.message}")
            emitRejected("read-error")
        } catch (e: Exception) {
            tmpFile.delete()
            Log.e(TAG, "Failed capturing URI ($uri): ${e.message}")
            emitRejected("read-error")
        }
    }

    private fun captureSharedUrl(
        action: String,
        sharedUrl: String,
        referrerPkg: String?,
        referrerConf: String,
        extraTitle: String?,
        extraSubject: String?,
        extraText: String?,
        extraHtmlText: String?
    ) {
        val captureId = UUID.randomUUID().toString()
        val receivedAt = System.currentTimeMillis()
        val parsed = try {
            Uri.parse(sharedUrl)
        } catch (_: Exception) {
            null
        }
        enqueueEnvelope(
            buildEnvelope(
                captureId = captureId,
                receivedAt = receivedAt,
                action = action,
                nativeAbsPath = null,
                nativeRelPath = null,
                byteLength = 0L,
                sha256 = null,
                mimeType = "text/uri-list",
                displayName = extraTitle,
                originalUri = sharedUrl,
                uriAuthority = parsed?.host,
                uriPath = parsed?.path,
                referrerPkg = referrerPkg,
                referrerConf = referrerConf,
                extraTitle = extraTitle,
                extraSubject = extraSubject,
                extraText = extraText,
                extraHtmlText = extraHtmlText,
                sniffVerdict = "url",
                sharedUrl = sharedUrl
            )
        )
    }

    private fun captureTextPayload(
        action: String,
        mimeType: String,
        fullText: String,
        referrerPkg: String?,
        referrerConf: String,
        extraTitle: String?,
        extraSubject: String?,
        extraText: String?,
        extraHtmlText: String?
    ) {
        val captureId = UUID.randomUUID().toString()
        val receivedAt = System.currentTimeMillis()
        val bytes = fullText.toByteArray(Charsets.UTF_8)

        if (bytes.size.toLong() > MAX_FILE_BYTES) {
            enqueueEnvelope(
                buildEnvelope(
                    captureId = captureId,
                    receivedAt = receivedAt,
                    action = action,
                    nativeAbsPath = null,
                    nativeRelPath = null,
                    byteLength = bytes.size.toLong(),
                    sha256 = null,
                    mimeType = mimeType,
                    displayName = extraTitle,
                    originalUri = null,
                    uriAuthority = null,
                    uriPath = null,
                    referrerPkg = referrerPkg,
                    referrerConf = referrerConf,
                    extraTitle = extraTitle,
                    extraSubject = extraSubject,
                    extraText = extraText,
                    extraHtmlText = extraHtmlText,
                    sniffVerdict = "too-large"
                )
            )
            return
        }

        val tmpFile = File(inboxDir, "$captureId.raw.tmp")
        val targetFile = File(inboxDir, "$captureId.raw")
        try {
            FileOutputStream(tmpFile).use { out ->
                out.write(bytes)
            }
            if (!tmpFile.renameTo(targetFile)) {
                tmpFile.copyTo(targetFile, overwrite = true)
                tmpFile.delete()
            }
            val shaHex = MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it) }

            enqueueEnvelope(
                buildEnvelope(
                    captureId = captureId,
                    receivedAt = receivedAt,
                    action = action,
                    nativeAbsPath = targetFile.absolutePath,
                    nativeRelPath = "inbox/$captureId.raw",
                    byteLength = bytes.size.toLong(),
                    sha256 = shaHex,
                    mimeType = mimeType,
                    displayName = extraTitle,
                    originalUri = null,
                    uriAuthority = null,
                    uriPath = null,
                    referrerPkg = referrerPkg,
                    referrerConf = referrerConf,
                    extraTitle = extraTitle,
                    extraSubject = extraSubject,
                    extraText = extraText,
                    extraHtmlText = extraHtmlText,
                    sniffVerdict = "ok",
                    detectedFormat = "html"
                )
            )
        } catch (e: Exception) {
            tmpFile.delete()
            Log.e(TAG, "Failed capturing shared text: ${e.message}")
        }
    }

    private fun sanitizeDocId(docId: String): String {
        val cleaned = docId
            .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .trimStart('.')
        return cleaned.ifBlank { UUID.randomUUID().toString() }
    }

    private fun resolveSafeDocFolder(safeDocId: String): File {
        val docFolder = File(docsDir, safeDocId)
        val docsCanonical = docsDir.canonicalPath + File.separator
        val folderCanonical = docFolder.canonicalPath
        if (!folderCanonical.startsWith(docsCanonical)) {
            throw SecurityException("Invalid docId path: $safeDocId")
        }
        docFolder.mkdirs()
        return docFolder
    }

    fun saveDocRawText(docId: String, content: String): JSObject {
        return saveDocRawBytes(docId, content.toByteArray(Charsets.UTF_8))
    }

    fun saveDocRawBytes(docId: String, bytes: ByteArray): JSObject {
        val safeDocId = sanitizeDocId(docId)
        val docFolder = resolveSafeDocFolder(safeDocId)
        val tmpFile = File(docFolder, "raw.bin.tmp")
        val targetFile = File(docFolder, "raw.bin")

        FileOutputStream(tmpFile).use { out ->
            out.write(bytes)
        }
        if (!tmpFile.renameTo(targetFile)) {
            tmpFile.copyTo(targetFile, overwrite = true)
            tmpFile.delete()
        }

        return JSObject().apply {
            put("nativeAbsPath", targetFile.absolutePath)
            put("nativeRelPath", "docs/$safeDocId/raw.bin")
            put("byteLength", bytes.size.toLong())
        }
    }

    fun promoteInboxToVault(inboxPath: String, docId: String): JSObject {
        if (inboxPath.isBlank()) {
            throw IllegalArgumentException("Empty inboxPath")
        }
        val candidate = if (File(inboxPath).isAbsolute) File(inboxPath) else File(vaultRoot, inboxPath)
        val inboxCanonical = inboxDir.canonicalPath + File.separator
        val srcCanonical = candidate.canonicalPath
        if (!srcCanonical.startsWith(inboxCanonical) || !candidate.exists() || !candidate.isFile) {
            throw FileNotFoundException("Inbox file not found or outside inbox: $inboxPath")
        }

        val safeDocId = sanitizeDocId(docId)
        val docFolder = resolveSafeDocFolder(safeDocId)
        val targetFile = File(docFolder, "raw.bin")
        if (targetFile.exists()) {
            targetFile.delete()
        }

        if (!candidate.renameTo(targetFile)) {
            val tmpFile = File(docFolder, "raw.bin.tmp")
            try {
                candidate.copyTo(tmpFile, overwrite = true)
                if (!tmpFile.renameTo(targetFile)) {
                    tmpFile.copyTo(targetFile, overwrite = true)
                    tmpFile.delete()
                }
                candidate.delete()
            } catch (e: Exception) {
                tmpFile.delete()
                throw e
            }
        }

        return JSObject().apply {
            put("nativeAbsPath", targetFile.absolutePath)
            put("nativeRelPath", "docs/$safeDocId/raw.bin")
            put("byteLength", targetFile.length())
        }
    }

    fun deleteVaultPath(path: String) {
        val target = resolveInsideVault(path) ?: return
        if (target.isDirectory) {
            target.deleteRecursively()
        } else if (target.exists()) {
            val parent = target.parentFile
            target.delete()
            if (parent != null && parent.parentFile == docsDir && parent.list().isNullOrEmpty()) {
                parent.delete()
            }
        }
    }

    fun resolveInsideVault(path: String): File? {
        if (path.isBlank()) return null
        val candidate = if (File(path).isAbsolute) File(path) else File(vaultRoot, path)
        val rootCanonical = vaultRoot.canonicalPath + File.separator
        val targetCanonical = try {
            candidate.canonicalPath
        } catch (_: Exception) {
            return null
        }
        return if (targetCanonical.startsWith(rootCanonical)) candidate else null
    }

    private fun enqueueEnvelope(envelope: JSONObject) {
        val liveCallback: ((JSObject) -> Unit)?
        val jsPayload = jsonToJsObject(envelope)
        synchronized(queueLock) {
            val queue = readQueueLocked()
            queue.put(envelope)
            writeQueueLocked(queue)
            liveCallback = if (isJsReady) liveListener else null
        }
        liveCallback?.invoke(jsPayload)
    }

    private fun readQueueLocked(): JSONArray {
        if (!queueFile.exists()) return JSONArray()
        return try {
            JSONArray(queueFile.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            JSONArray()
        }
    }

    private fun writeQueueLocked(array: JSONArray) {
        val tmp = File(vaultRoot, "pending_queue.json.tmp")
        FileOutputStream(tmp).use { out ->
            out.write(array.toString().toByteArray(Charsets.UTF_8))
        }
        if (!tmp.renameTo(queueFile)) {
            tmp.copyTo(queueFile, overwrite = true)
            tmp.delete()
        }
    }

    private fun buildEnvelope(
        captureId: String,
        receivedAt: Long,
        action: String,
        nativeAbsPath: String?,
        nativeRelPath: String?,
        byteLength: Long,
        sha256: String?,
        mimeType: String?,
        displayName: String?,
        originalUri: String?,
        uriAuthority: String?,
        uriPath: String?,
        referrerPkg: String?,
        referrerConf: String,
        extraTitle: String?,
        extraSubject: String?,
        extraText: String?,
        extraHtmlText: String?,
        sniffVerdict: String,
        sharedUrl: String? = null,
        detectedFormat: String? = null
    ): JSONObject = JSONObject().apply {
        put("captureId", captureId)
        put("receivedAt", receivedAt)
        put("action", action)
        nativeAbsPath?.let { put("nativeAbsPath", it) }
        nativeRelPath?.let { put("nativeRelPath", it) }
        put("byteLength", byteLength)
        sha256?.let { put("sha256", it) }
        mimeType?.let { put("mimeType", it) }
        displayName?.let { put("displayName", it) }
        originalUri?.let { put("originalUri", it) }
        uriAuthority?.let { put("uriAuthority", it) }
        uriPath?.let { put("uriPath", it) }
        referrerPkg?.let { put("referrerPackage", it) }
        put("referrerConfidence", referrerConf)
        extraTitle?.let { put("extraTitle", it) }
        extraSubject?.let { put("extraSubject", it) }
        extraText?.let { put("extraText", it) }
        extraHtmlText?.let { put("extraHtmlText", it) }
        sharedUrl?.let { put("sharedUrl", it) }
        detectedFormat?.let { put("detectedFormat", it) }
        put("sniffVerdict", sniffVerdict)
    }

    private fun jsonToJsObject(obj: JSONObject): JSObject {
        val out = JSObject()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            out.put(k, obj.opt(k))
        }
        return out
    }

    private fun resolveReferrer(
        extraReferrerUri: Uri?,
        extraReferrerName: String?,
        activityReferrer: String?,
        isNewIntent: Boolean,
        previousReferrer: String? = null
    ): Pair<String?, String> {
        val fromExtraUri = extractPackageFromReferrer(extraReferrerUri?.toString())
        if (fromExtraUri != null) return fromExtraUri to "high"

        val fromExtraName = extractPackageFromReferrer(extraReferrerName)
        if (fromExtraName != null) return fromExtraName to "high"

        val fromActivity = extractPackageFromReferrer(activityReferrer)
        if (!isNewIntent) {
            if (fromActivity != null) return fromActivity to "high"
            return null to "low"
        }

        // In singleTask mode, activity.referrer on onNewIntent() is never treated as "high" so
        // fingerprint.ts always enforces uriAuthority contradiction guards (L3 anti-hijack).
        // If it changed since the previous intent it is at most "medium"; if unchanged it is "low".
        if (fromActivity != null) {
            val prevPkg = extractPackageFromReferrer(previousReferrer)
            return if (prevPkg == null || fromActivity != prevPkg) {
                fromActivity to "medium"
            } else {
                fromActivity to "low"
            }
        }

        return null to "low"
    }

    private fun isIgnoredReferrerPackage(pkg: String): Boolean {
        val low = pkg.lowercase().trim()
        if (low.isBlank() || low == appContext.packageName.lowercase()) return true
        if (low == "android" ||
            low == "com.android.systemui" ||
            low == "com.huawei.android.internal.app" ||
            low == "com.hihonor.android.internal.app"
        ) {
            return true
        }
        return low.endsWith(".intentresolver") || low.endsWith(".resolver")
    }

    private fun extractPackageFromReferrer(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val candidate: String? = if (raw.startsWith("android-app://")) {
            Uri.parse(raw).host?.takeIf { it.isNotBlank() }
        } else if (raw.contains('.') && !raw.contains("://")) {
            raw.trim()
        } else {
            null
        }
        val pkg = candidate ?: return null
        return if (isIgnoredReferrerPackage(pkg)) null else pkg
    }

    private fun collectCategorizedUris(intent: Intent): Pair<List<Uri>, List<String>> {
        val streamUris = LinkedHashSet<Uri>()
        val webUrls = LinkedHashSet<String>()

        fun addUri(uri: Uri?) {
            if (uri == null) return
            when (uri.scheme?.lowercase()) {
                "http", "https" -> webUrls.add(uri.toString())
                else -> streamUris.add(uri)
            }
        }

        addUri(intent.data)
        addUri(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            ?.forEach { addUri(it) }
        val clip = intent.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                addUri(clip.getItemAt(i)?.uri)
            }
        }
        return streamUris.toList() to webUrls.toList()
    }

    private fun safeGetMimeType(resolver: ContentResolver, uri: Uri): String? = try {
        resolver.getType(uri)?.lowercase()
    } catch (_: Exception) {
        null
    }

    private fun resolveEffectiveMimeType(
        intentMime: String?,
        resolver: ContentResolver,
        uri: Uri
    ): String? {
        val cleanIntent = intentMime
            ?.substringBefore(';')
            ?.trim()
            ?.lowercase()
            ?.takeIf { it.isNotBlank() }
        val isGenericIntent = cleanIntent == null ||
            cleanIntent == "*/*" ||
            cleanIntent == "application/octet-stream" ||
            cleanIntent == "application/zip" ||
            cleanIntent == "application/x-zip-compressed"
        if (!isGenericIntent) return cleanIntent

        val fromResolver = safeGetMimeType(resolver, uri)
            ?.substringBefore(';')
            ?.trim()
            ?.lowercase()
            ?.takeIf { it.isNotBlank() }
        return when {
            fromResolver == null -> cleanIntent
            fromResolver != "*/*" && fromResolver != "application/octet-stream" -> fromResolver
            else -> cleanIntent ?: fromResolver
        }
    }

    private fun inspectZipForDocx(file: File): Boolean {
        return try {
            ZipFile(file).use { zip ->
                var hasWordEntry = false
                val entries = zip.entries()
                while (entries.hasMoreElements()) {
                    val entryName = entries.nextElement().name.replace('\\', '/').lowercase()
                    if (entryName == "xl/workbook.xml" || entryName == "ppt/presentation.xml") {
                        return false
                    }
                    if (entryName == "word/document.xml" || entryName.startsWith("word/")) {
                        hasWordEntry = true
                    }
                }
                hasWordEntry
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun queryDisplayName(resolver: ContentResolver, uri: Uri): String? {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT) return null
        return try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && c.moveToFirst()) c.getString(idx) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun isBlacklistedByL0(mimeType: String?, pathOrName: String?): Boolean {
        val normalizedName = pathOrName
            ?.substringBefore('?')
            ?.substringBefore('#')
            ?.lowercase()
            ?.trim()
            ?.replace(Regex("\\.\\d+$"), "")
            ?: ""
        if (normalizedName.isNotEmpty() && BLOCKED_EXTENSIONS.any { normalizedName.endsWith(it) }) {
            return true
        }
        val m = mimeType?.substringBefore(';')?.lowercase()?.trim()
        if (m != null) {
            if (m.startsWith("image/") || m.startsWith("video/") || m.startsWith("audio/")) {
                return true
            }
            if (m in BLOCKED_MIMES) return true
        }
        return false
    }

    /**
     * L1 binary & format sniffing (first 8KB): identifies PDF, DOC (OLE2/RTF/disguised text),
     * DOCX (ZIP + word/ or .docx hint), rejects known binary magic headers and non-UTF-16/32 NUL bytes,
     * and treats remaining non-binary payloads as "html".
     */
    private fun detectFormatByL1(head: ByteArray, mimeType: String?, fileName: String?): String? {
        return Companion.detectFormatByL1(head, mimeType, fileName, allowZipPending = true)
    }

    private fun pickRawHtmlText(vararg candidates: String?): String? {
        for (raw in candidates) {
            if (raw.isNullOrBlank()) continue
            val trimmed = raw.trim()
            if (trimmed.startsWith("data:text/html", ignoreCase = true)) return raw
            if (RAW_HTML_SIGNAL_RE.containsMatchIn(trimmed.take(8192))) return raw
        }
        return null
    }

    /**
     * Only treats EXTRA_HTML_TEXT / clipHtml as real HTML (overriding a shared plain URL) when it
     * is clearly a full standalone HTML document rather than a short rich-text <div><a href=...> link wrapper.
     */
    private fun pickSubstantialRichHtml(sharedUrl: String, vararg htmlCandidates: String?): String? {
        for (raw in htmlCandidates) {
            if (raw.isNullOrBlank()) continue
            val trimmed = raw.trim()
            val isFullDoc = trimmed.contains("<!doctype html", ignoreCase = true) ||
                (trimmed.contains("<html", ignoreCase = true) && trimmed.contains("</html>", ignoreCase = true))
            if (isFullDoc && trimmed.length > sharedUrl.length + 120) {
                return raw
            }
        }
        return null
    }

    private fun extractFirstHttpUrl(vararg candidates: String?): String? {
        for (raw in candidates) {
            if (raw.isNullOrBlank()) continue
            val match = HTTP_URL_RE.find(raw) ?: continue
            val cleaned = match.value.trimEnd('.', ',', ';', ')', ']', '>', '"', '\'')
            if (cleaned.startsWith("http://", ignoreCase = true) || cleaned.startsWith("https://", ignoreCase = true)) {
                return cleaned
            }
        }
        return null
    }

    private fun pickBestSharedHtmlText(vararg candidates: String?): String? {
        val nonBlank = candidates.mapNotNull { it?.takeIf { s -> s.isNotBlank() } }
        if (nonBlank.isEmpty()) return null
        return nonBlank.firstOrNull { s ->
            s.contains('<') || s.contains("```") || s.contains("&lt;") ||
                s.trimStart().startsWith("data:text/html", ignoreCase = true)
        } ?: nonBlank.first()
    }

    private fun truncateText(value: String?, maxChars: Int): String? {
        if (value == null) return null
        return if (value.length <= maxChars) value else value.substring(0, maxChars)
    }

    companion object {
        private const val TAG = "HtmlFileVault"
        private const val COPY_BUFFER_BYTES = 64 * 1024
        private const val SNIFF_HEAD_BYTES = 8 * 1024
        private const val MAX_PREVIEW_CHARS = 16 * 1024
        private const val MAX_FILE_BYTES = 100L * 1024 * 1024
        private const val MAX_BASE64_FALLBACK_BYTES = 16L * 1024 * 1024
        private const val STALE_TEMP_AGE_MS = 24L * 60 * 60 * 1000
        private const val FORMAT_ZIP_PENDING = "zip-pending"

        // Note: application/zip is intentionally NOT blocked at L0 because Android file managers /
        // downloaders frequently report application/zip for OOXML .docx files; real ZIP archives
        // are rejected by extension at L0 or by L1/central-directory inspection.
        private val BLOCKED_MIMES = setOf(
            "application/x-rar-compressed",
            "application/x-7z-compressed",
            "application/gzip",
            "application/vnd.android.package-archive",
            "application/x-msdownload",
            "application/vnd.ms-excel",
            "application/x-excel",
            "application/msexcel",
            "application/vnd.ms-powerpoint",
            "application/mspowerpoint",
            "application/x-mspowerpoint",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/wps-office.xls",
            "application/wps-office.xlsx",
            "application/wps-office.ppt",
            "application/wps-office.pptx"
        )

        private val BLOCKED_EXTENSIONS = listOf(
            ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp",
            ".zip", ".rar", ".7z", ".gz", ".tar", ".apk", ".exe", ".dmg",
            ".mp4", ".mkv", ".mov", ".mp3", ".wav", ".flac",
            ".xls", ".xlsx", ".ppt", ".pptx"
        )

        private val DOC_MIMES = setOf(
            "application/msword",
            "application/x-msword",
            "application/vnd.ms-word",
            "application/wps-office.doc",
            "application/wps-office.dot",
            "application/kswps",
            "application/x-wps",
            "application/rtf",
            "text/rtf",
            "application/x-rtf",
            "text/richtext"
        )

        private val DOCX_MIMES = setOf(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-word.document.macroenabled.12",
            "application/wps-office.docx",
            "application/wps-office.dotx",
            "application/vnd.wps-office.docx"
        )

        private val SPREADSHEET_OR_SLIDE_OLE_MIMES = setOf(
            "application/vnd.ms-excel",
            "application/x-excel",
            "application/msexcel",
            "application/vnd.ms-powerpoint",
            "application/mspowerpoint",
            "application/x-mspowerpoint",
            "application/wps-office.xls",
            "application/wps-office.ppt"
        )

        private val BLOCKED_ZIP_MIMES = setOf(
            "application/vnd.android.package-archive",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/wps-office.xlsx",
            "application/wps-office.pptx"
        )

        private val MAGIC_PDF = "%PDF-".toByteArray(Charsets.US_ASCII)
        private val MAGIC_OLE2 = byteArrayOf(
            0xD0.toByte(), 0xCF.toByte(), 0x11, 0xE0.toByte(),
            0xA1.toByte(), 0xB1.toByte(), 0x1A, 0xE1.toByte()
        )
        private val MAGIC_OOXML_CONTENT_TYPES = "[Content_Types].xml".toByteArray(Charsets.US_ASCII)
        private val MAGIC_OOXML_RELS = "_rels/".toByteArray(Charsets.US_ASCII)
        private val MAGIC_OOXML_DOCPROPS = "docProps/".toByteArray(Charsets.US_ASCII)
        private val MAGIC_OOXML_CUSTOM_XML = "customXml/".toByteArray(Charsets.US_ASCII)
        private val MAGIC_RTF = "{\\rtf".toByteArray(Charsets.US_ASCII)
        private val MAGIC_PNG = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47)
        private val MAGIC_JPEG = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte())
        private val MAGIC_GIF = "GIF8".toByteArray(Charsets.US_ASCII)
        private val MAGIC_ZIP = byteArrayOf(0x50, 0x4B, 0x03, 0x04)
        private val MAGIC_GZIP = byteArrayOf(0x1F, 0x8B.toByte())
        private val MAGIC_RAR = byteArrayOf(0x52, 0x61, 0x72, 0x21)
        private val MAGIC_7Z = byteArrayOf(0x37, 0x7A, 0xBC.toByte(), 0xAF.toByte(), 0x27, 0x1C)
        private val MAGIC_SQLITE = "SQLite format 3".toByteArray(Charsets.US_ASCII)
        private val MAGIC_ELF = byteArrayOf(0x7F, 0x45, 0x4C, 0x46)

        internal fun detectFormatByL1(
            head: ByteArray,
            mimeType: String?,
            fileName: String?,
            allowZipPending: Boolean = false
        ): String? {
            if (head.isEmpty()) return "html"

            val normMime = mimeType?.lowercase()?.substringBefore(';')?.trim() ?: ""
            val normName = fileName
                ?.substringBefore('?')
                ?.substringBefore('#')
                ?.lowercase()
                ?.trim()
                ?.replace(Regex("\\.\\d+$"), "")
                ?: ""

            // 1. PDF magic within first 1024 bytes
            if (containsBytes(head, MAGIC_PDF, minOf(head.size, 1024))) {
                return "pdf"
            }

            // 2. OLE2 Compound Document (.doc) — reject explicit Excel/PowerPoint hints;
            //    full directory sector verification (WordDocument vs Workbook/PowerPoint Document)
            //    runs in TypeScript sniffDocument() because large .doc files keep directories near EOF.
            if (startsWith(head, MAGIC_OLE2)) {
                val isSpreadsheetOrSlide = normName.endsWith(".xls") ||
                    normName.endsWith(".ppt") ||
                    normName.endsWith(".xlt") ||
                    normName.endsWith(".pps") ||
                    normMime in SPREADSHEET_OR_SLIDE_OLE_MIMES
                if (isSpreadsheetOrSlide) {
                    return null
                }
                return "doc"
            }

            // 3. ZIP container — accept DOCX only, reject generic ZIP/APK/XLSX/PPTX.
            //    When word/ is pushed past the first 8KB (e.g. by docProps/thumbnail.* or swapped
            //    .docx-as-.doc / WPS entry order), defer verification to full ZIP central-directory
            //    inspection via ZipFile after copy.
            if (startsWith(head, MAGIC_ZIP)) {
                val isBlockedZip = normName.endsWith(".apk") ||
                    normName.endsWith(".zip") ||
                    normName.endsWith(".xlsx") ||
                    normName.endsWith(".pptx") ||
                    normName.endsWith(".jar") ||
                    normMime in BLOCKED_ZIP_MIMES
                if (isBlockedZip) {
                    return null
                }
                if (hasZipLocalHeaderWordEntry(head)) {
                    return "docx"
                }
                val hasDocxHint = normName.endsWith(".docx") ||
                    normName.endsWith(".docm") ||
                    normMime in DOCX_MIMES
                val hasDocHint = normName.endsWith(".doc") ||
                    normMime in DOC_MIMES
                if (!allowZipPending) {
                    return if (hasDocxHint) "docx" else null
                }
                val looksLikeOoxml = containsBytes(head, MAGIC_OOXML_CONTENT_TYPES, head.size) ||
                    containsBytes(head, MAGIC_OOXML_RELS, head.size) ||
                    containsBytes(head, MAGIC_OOXML_DOCPROPS, head.size) ||
                    containsBytes(head, MAGIC_OOXML_CUSTOM_XML, head.size)
                if (hasDocxHint || hasDocHint || looksLikeOoxml) {
                    return FORMAT_ZIP_PENDING
                }
                return null
            }

            // 4. RTF document
            if (startsWithRtf(head)) {
                return "doc"
            }

            // 5. Reject known binary formats and non-UTF-16/32 NUL bytes
            val hasUtf16Or32Bom =
                (head.size >= 2 && head[0] == 0xFF.toByte() && head[1] == 0xFE.toByte()) ||
                    (head.size >= 2 && head[0] == 0xFE.toByte() && head[1] == 0xFF.toByte()) ||
                    (head.size >= 4 && head[0] == 0x00.toByte() && head[1] == 0x00.toByte() &&
                        head[2] == 0xFE.toByte() && head[3] == 0xFF.toByte())
            val isUtf16Text = hasUtf16Or32Bom || looksLikeUtf16NoBom(head)

            if (startsWith(head, MAGIC_PNG) ||
                startsWith(head, MAGIC_JPEG) ||
                startsWith(head, MAGIC_GIF) ||
                startsWith(head, MAGIC_GZIP) ||
                startsWith(head, MAGIC_RAR) ||
                startsWith(head, MAGIC_7Z) ||
                startsWith(head, MAGIC_SQLITE) ||
                startsWith(head, MAGIC_ELF) ||
                isWebp(head)
            ) {
                return null
            }

            if (!isUtf16Text && head.any { it == 0x00.toByte() }) {
                return null
            }

            // 6. Disguised text/HTML/MHTML/WordXML-saved .doc file (including WPS/legacy Word MIMEs)
            if (normName.endsWith(".doc") || normName.endsWith(".rtf") || normMime in DOC_MIMES) {
                return "doc"
            }

            return "html"
        }

        private fun hasZipLocalHeaderWordEntry(data: ByteArray): Boolean {
            var pos = 0
            while (pos + 30 <= data.size) {
                if (data[pos] != 0x50.toByte() ||
                    data[pos + 1] != 0x4B.toByte() ||
                    data[pos + 2] != 0x03.toByte() ||
                    data[pos + 3] != 0x04.toByte()
                ) {
                    break
                }
                val gpFlag = readU16Le(data, pos + 6)
                val compSize = readU32Le(data, pos + 18)
                val nameLen = readU16Le(data, pos + 26)
                val extraLen = readU16Le(data, pos + 28)
                val nameStart = pos + 30
                val nameEnd = nameStart + nameLen
                if (nameEnd > data.size) {
                    break
                }
                if (isAsciiWordPrefix(data, nameStart, nameLen)) {
                    return true
                }
                if ((gpFlag and 0x0008) != 0 && compSize == 0L) {
                    break
                }
                val nextPos = nameEnd.toLong() + extraLen.toLong() + compSize
                if (nextPos <= pos.toLong() || nextPos > data.size.toLong()) {
                    break
                }
                pos = nextPos.toInt()
            }
            return false
        }

        private fun readU16Le(data: ByteArray, offset: Int): Int {
            return (data[offset].toInt() and 0xFF) or
                ((data[offset + 1].toInt() and 0xFF) shl 8)
        }

        private fun readU32Le(data: ByteArray, offset: Int): Long {
            return (data[offset].toLong() and 0xFFL) or
                ((data[offset + 1].toLong() and 0xFFL) shl 8) or
                ((data[offset + 2].toLong() and 0xFFL) shl 16) or
                ((data[offset + 3].toLong() and 0xFFL) shl 24)
        }

        private fun isAsciiWordPrefix(data: ByteArray, start: Int, nameLen: Int): Boolean {
            if (nameLen < 5 || start + 5 > data.size) return false
            val b0 = data[start].toInt() and 0xFF
            val b1 = data[start + 1].toInt() and 0xFF
            val b2 = data[start + 2].toInt() and 0xFF
            val b3 = data[start + 3].toInt() and 0xFF
            val b4 = data[start + 4].toInt() and 0xFF
            val c0 = if (b0 in 65..90) b0 + 32 else b0
            val c1 = if (b1 in 65..90) b1 + 32 else b1
            val c2 = if (b2 in 65..90) b2 + 32 else b2
            val c3 = if (b3 in 65..90) b3 + 32 else b3
            return c0 == 'w'.code && c1 == 'o'.code && c2 == 'r'.code && c3 == 'd'.code &&
                (b4 == '/'.code || b4 == '\\'.code)
        }

        private fun looksLikeUtf16NoBom(data: ByteArray): Boolean {
            if (data.size < 16) return false
            val sampleLen = minOf(data.size, 512) and 1.inv()
            val half = sampleLen / 2
            if (half <= 0) return false
            var evenNuls = 0
            var oddNuls = 0
            var i = 0
            while (i < sampleLen) {
                if (data[i] == 0x00.toByte()) evenNuls++
                if (data[i + 1] == 0x00.toByte()) oddNuls++
                i += 2
            }
            val evenRatio = evenNuls.toDouble() / half
            val oddRatio = oddNuls.toDouble() / half
            return (oddRatio > 0.35 && evenRatio < 0.05) || (evenRatio > 0.35 && oddRatio < 0.05)
        }

        private fun startsWith(data: ByteArray, prefix: ByteArray): Boolean {
            if (data.size < prefix.size) return false
            for (i in prefix.indices) {
                if (data[i] != prefix[i]) return false
            }
            return true
        }

        private fun containsBytes(haystack: ByteArray, needle: ByteArray, maxLen: Int): Boolean {
            val limit = minOf(haystack.size, maxLen)
            if (needle.isEmpty() || limit < needle.size) return false
            val lastStart = limit - needle.size
            outer@ for (i in 0..lastStart) {
                for (j in needle.indices) {
                    if (haystack[i + j] != needle[j]) continue@outer
                }
                return true
            }
            return false
        }

        private fun startsWithRtf(data: ByteArray): Boolean {
            var i = 0
            if (data.size >= 3 && data[0] == 0xEF.toByte() && data[1] == 0xBB.toByte() && data[2] == 0xBF.toByte()) {
                i = 3
            }
            while (i < data.size && (data[i] == ' '.code.toByte() || data[i] == '\t'.code.toByte() ||
                data[i] == '\r'.code.toByte() || data[i] == '\n'.code.toByte())
            ) {
                i++
            }
            if (data.size - i < MAGIC_RTF.size) return false
            for (k in MAGIC_RTF.indices) {
                if (data[i + k] != MAGIC_RTF[k]) return false
            }
            return true
        }

        private fun isWebp(data: ByteArray): Boolean {
            if (data.size < 12) return false
            return data[0] == 'R'.code.toByte() && data[1] == 'I'.code.toByte() &&
                data[2] == 'F'.code.toByte() && data[3] == 'F'.code.toByte() &&
                data[8] == 'W'.code.toByte() && data[9] == 'E'.code.toByte() &&
                data[10] == 'B'.code.toByte() && data[11] == 'P'.code.toByte()
        }

        private val HTTP_URL_RE = Regex("https?://[^\\s<>\"'\\u3000-\\u303f\\uff00-\\uffef]+", RegexOption.IGNORE_CASE)
        private val RAW_HTML_SIGNAL_RE = Regex(
            "(<!doctype\\s+html\\b|<html[\\s>]|<head[\\s>]|<body[\\s>]|<svg\\b|<div\\b|<section\\b|<article\\b|<main\\b|<header\\b|<footer\\b|<table\\b|<form\\b|<ul\\b|<ol\\b|<p[\\s>]|<h[1-6][\\s>]|<a\\s+href\\s*=|<img\\b|<script\\b|<style\\b|<canvas\\b|```(?:html|htm|xhtml|svg)?\\s*\\r?\\n|&lt;!doctype\\s+html\\b|&lt;html\\b)",
            RegexOption.IGNORE_CASE
        )

        @Volatile
        private var instance: HtmlFileVault? = null

        fun getInstance(context: Context): HtmlFileVault {
            return instance ?: synchronized(this) {
                instance ?: HtmlFileVault(context.applicationContext).also { instance = it }
            }
        }
    }
}
