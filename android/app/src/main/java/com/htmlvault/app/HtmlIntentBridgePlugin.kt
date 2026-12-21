package com.htmlvault.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream

@CapacitorPlugin(name = "HtmlIntentBridge")
class HtmlIntentBridgePlugin : Plugin() {

    private val vault: HtmlFileVault by lazy {
        HtmlFileVault.getInstance(context.applicationContext)
    }

    override fun load() {
        vault.setLiveListener { payload ->
            dispatchIncomingToJs(payload)
        }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        replayPendingIfReady()
    }

    override fun handleOnDestroy() {
        vault.setLiveListener(null)
        HtmlUrlFetcher.cancelAllActive()
    }

    private fun dispatchIncomingToJs(payload: JSObject) {
        val act = activity ?: return
        if (act.isFinishing || act.isDestroyed) return
        act.runOnUiThread {
            if (act.isFinishing || act.isDestroyed) return@runOnUiThread
            // Dispatch strictly on the UI thread; retain if JS listener is mid-registration.
            val retain = !hasListeners("incomingHtml")
            notifyListeners("incomingHtml", payload, retain)
        }
    }

    private fun replayPendingIfReady() {
        val act = activity ?: return
        if (act.isFinishing || act.isDestroyed) return
        vault.submitIo {
            val pending = vault.peekPendingIfReady()
            if (pending.isEmpty()) return@submitIo
            act.runOnUiThread {
                if (act.isFinishing || act.isDestroyed) return@runOnUiThread
                if (!hasListeners("incomingHtml")) return@runOnUiThread
                for (item in pending) {
                    notifyListeners("incomingHtml", item, false)
                }
            }
        }
    }

    fun dispatchBackPress(): Boolean {
        if (!hasListeners("hardwareBackPress")) {
            return false
        }
        notifyListeners("hardwareBackPress", JSObject())
        return true
    }

    @PluginMethod
    fun setBackInterceptEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        (activity as? MainActivity)?.setBackInterceptEnabled(enabled)
        call.resolve()
    }

    @PluginMethod
    fun minimizeApp(call: PluginCall) {
        (activity as? MainActivity)?.minimizeAppToBackground()
        call.resolve()
    }

    @PluginMethod
    fun markReadyAndDrain(call: PluginCall) {
        val items = vault.markReadyAndDrain()
        call.resolve(JSObject().put("items", items))
    }

    @PluginMethod
    fun ackIncoming(call: PluginCall) {
        val rawIds = call.getArray("ids")
        val ids = HashSet<String>()
        if (rawIds != null) {
            for (i in 0 until rawIds.length()) {
                val id = rawIds.optString(i)
                if (!id.isNullOrBlank()) ids.add(id)
            }
        }
        vault.ackIncoming(ids)
        call.resolve()
    }

    @PluginMethod
    fun saveVaultFileText(call: PluginCall) {
        val docId = call.getString("docId")
        val content = call.getString("content")
        if (docId.isNullOrBlank() || content == null) {
            call.reject("Missing docId or content")
            return
        }
        vault.submitIo {
            try {
                val saved = vault.saveDocRawText(docId, content)
                call.resolve(saved)
            } catch (e: Exception) {
                call.reject("Failed saving vault file: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun saveVaultFileBase64(call: PluginCall) {
        val docId = call.getString("docId")
        val base64 = call.getString("base64")
        if (docId.isNullOrBlank() || base64 == null) {
            call.reject("Missing docId or base64")
            return
        }
        vault.submitIo {
            try {
                val bytes = decodeBase64Payload(base64)
                val saved = vault.saveDocRawBytes(docId, bytes)
                call.resolve(saved)
            } catch (e: Exception) {
                call.reject("Failed saving base64 vault file: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun promoteInboxToVault(call: PluginCall) {
        val inboxAbsPath = call.getString("inboxAbsPath")
        val docId = call.getString("docId")
        if (inboxAbsPath.isNullOrBlank() || docId.isNullOrBlank()) {
            call.reject("Missing inboxAbsPath or docId")
            return
        }
        vault.submitIo {
            try {
                val saved = vault.promoteInboxToVault(inboxAbsPath, docId)
                call.resolve(saved)
            } catch (e: Exception) {
                call.reject("Failed promoting inbox file: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun deleteVaultFile(call: PluginCall) {
        val path = call.getString("path") ?: ""
        try {
            vault.deleteVaultPath(path)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Failed deleting vault file: ${e.message}")
        }
    }

    @PluginMethod
    fun readVaultFileBase64(call: PluginCall) {
        val path = call.getString("path")
        if (path.isNullOrBlank()) {
            call.reject("Missing path")
            return
        }
        vault.submitIo {
            try {
                val base64 = vault.readVaultFileBase64(path)
                call.resolve(JSObject().put("base64", base64))
            } catch (e: Exception) {
                call.reject("Failed reading vault file: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun setFallbackAliasEnabled(call: PluginCall) {
        // Fallback MIME types are merged directly into MainActivity so OS pickers show a single entry.
        call.resolve()
    }

    @PluginMethod
    fun shareHtmlFile(call: PluginCall) {
        val title = call.getString("title") ?: "HTML 文档"
        val rawFileName = call.getString("fileName") ?: "document.html"
        val explicitMime = call.getString("mimeType")
        val nativeAbsPath = call.getString("nativeAbsPath")
        val htmlContent = call.getString("html")
        val base64Content = call.getString("base64")

        vault.submitIo {
            try {
                val resolvedMime = resolveExportMimeType(explicitMime, rawFileName)
                val outFile = prepareExportFile(
                    rawFileName = rawFileName,
                    resolvedMime = resolvedMime,
                    nativeAbsPath = nativeAbsPath,
                    htmlContent = htmlContent,
                    base64Content = base64Content
                )

                val authority = "${context.packageName}.vault.fileprovider"
                val contentUri = FileProvider.getUriForFile(context, authority, outFile)
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = resolvedMime
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TITLE, title)
                    putExtra(Intent.EXTRA_STREAM, contentUri)
                    clipData = ClipData.newUri(context.contentResolver, title, contentUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(sendIntent, title).apply {
                    putExtra(
                        Intent.EXTRA_EXCLUDE_COMPONENTS,
                        arrayOf(
                            ComponentName(context.packageName, "${context.packageName}.MainActivity")
                        )
                    )
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                launchChooserIntent(chooser, call, "Failed sharing file")
            } catch (e: Exception) {
                call.reject("Failed sharing file: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun openWithExternalApp(call: PluginCall) {
        val title = call.getString("title") ?: "打开文档"
        val rawFileName = call.getString("fileName") ?: "document.html"
        val explicitMime = call.getString("mimeType")
        val nativeAbsPath = call.getString("nativeAbsPath")
        val htmlContent = call.getString("html")
        val base64Content = call.getString("base64")

        vault.submitIo {
            try {
                val resolvedMime = resolveExportMimeType(explicitMime, rawFileName)
                val outFile = prepareExportFile(
                    rawFileName = rawFileName,
                    resolvedMime = resolvedMime,
                    nativeAbsPath = nativeAbsPath,
                    htmlContent = htmlContent,
                    base64Content = base64Content
                )

                val authority = "${context.packageName}.vault.fileprovider"
                val contentUri = FileProvider.getUriForFile(context, authority, outFile)
                val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, resolvedMime)
                    clipData = ClipData.newUri(context.contentResolver, title, contentUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(viewIntent, title).apply {
                    putExtra(
                        Intent.EXTRA_EXCLUDE_COMPONENTS,
                        arrayOf(
                            ComponentName(context.packageName, "${context.packageName}.MainActivity")
                        )
                    )
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                launchChooserIntent(chooser, call, "Failed opening file with external app")
            } catch (e: Exception) {
                call.reject("Failed opening file with external app: ${e.message}")
            }
        }
    }

    private fun launchChooserIntent(chooser: Intent, call: PluginCall, errorPrefix: String) {
        val act = activity
        if (act != null && !act.isFinishing && !act.isDestroyed) {
            act.runOnUiThread {
                try {
                    act.startActivity(chooser)
                    call.resolve()
                } catch (e: Exception) {
                    call.reject("$errorPrefix: ${e.message}")
                }
            }
        } else {
            try {
                context.startActivity(chooser)
                call.resolve()
            } catch (e: Exception) {
                call.reject("$errorPrefix: ${e.message}")
            }
        }
    }

    private fun decodeBase64Payload(raw: String): ByteArray {
        val payload = if (raw.startsWith("data:", ignoreCase = true) && raw.contains(";base64,", ignoreCase = true)) {
            raw.substringAfter(";base64,")
        } else {
            raw
        }
        return Base64.decode(payload, Base64.DEFAULT)
    }

    private fun resolveExportMimeType(explicitMime: String?, fileName: String): String {
        val cleanMime = explicitMime?.substringBefore(';')?.trim()?.lowercase()
        if (!cleanMime.isNullOrBlank() && cleanMime != "*/*" && cleanMime != "application/octet-stream") {
            return cleanMime
        }
        val low = fileName.lowercase().trim()
        return when {
            low.endsWith(".pdf") -> "application/pdf"
            low.endsWith(".doc") -> "application/msword"
            low.endsWith(".docx") -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            low.endsWith(".svg") -> "image/svg+xml"
            low.endsWith(".mhtml") || low.endsWith(".mht") -> "multipart/related"
            else -> "text/html"
        }
    }

    private fun prepareExportFile(
        rawFileName: String,
        resolvedMime: String,
        nativeAbsPath: String?,
        htmlContent: String?,
        base64Content: String?
    ): File {
        val defaultExt = when (resolvedMime) {
            "application/pdf" -> ".pdf"
            "application/msword" -> ".doc"
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> ".docx"
            "image/svg+xml" -> ".svg"
            else -> ".html"
        }
        val shareDir = File(context.cacheDir, "share").apply { mkdirs() }
        val safeName = rawFileName
            .replace(Regex("[^a-zA-Z0-9\\u4e00-\\u9fa5._-]"), "_")
            .trimStart('.')
            .ifBlank { "document$defaultExt" }
            .let { if (it.contains('.')) it else "$it$defaultExt" }
        val outFile = File(shareDir, safeName)

        val sourceFile = nativeAbsPath?.let { vault.resolveInsideVault(it) }
        if (sourceFile != null && sourceFile.exists() && sourceFile.isFile) {
            sourceFile.copyTo(outFile, overwrite = true)
        } else if (!base64Content.isNullOrBlank()) {
            val bytes = decodeBase64Payload(base64Content)
            FileOutputStream(outFile).use { it.write(bytes) }
        } else if (htmlContent != null) {
            FileOutputStream(outFile).use { it.write(htmlContent.toByteArray(Charsets.UTF_8)) }
        } else {
            throw IllegalArgumentException("Nothing to share")
        }
        return outFile
    }

    @PluginMethod
    fun readClipboardText(call: PluginCall) {
        val act = activity
        if (act == null || act.isFinishing || act.isDestroyed) {
            call.resolve(JSObject().put("text", ""))
            return
        }
        act.runOnUiThread {
            try {
                val cm = act.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val clip = cm?.primaryClip
                var text = ""
                if (clip != null && clip.itemCount > 0) {
                    val item = clip.getItemAt(0)
                    val html = item.htmlText
                    val plain = item.coerceToText(act)?.toString()
                    text = when {
                        !plain.isNullOrBlank() && (plain.contains('<') || plain.contains("```")) -> plain
                        !plain.isNullOrBlank() && Regex("https?://\\S+", RegexOption.IGNORE_CASE).containsMatchIn(plain) -> plain
                        !html.isNullOrBlank() -> html
                        !plain.isNullOrBlank() -> plain
                        else -> ""
                    }
                }
                call.resolve(JSObject().put("text", text))
            } catch (_: Exception) {
                call.resolve(JSObject().put("text", ""))
            }
        }
    }

    @PluginMethod
    fun fetchHtmlFromUrl(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim() ?: ""
        if (rawUrl.isBlank()) {
            call.reject("请输入有效链接")
            return
        }
        HtmlUrlFetcher.fetchHtml(
            activity = activity,
            appContext = context.applicationContext,
            rawUrl = rawUrl,
            onSuccess = { res ->
                val out = JSObject().apply {
                    put("kind", res.kind)
                    put("html", res.html)
                    put("finalUrl", res.finalUrl)
                    put("sourceKind", res.sourceKind)
                    put("byteLength", res.byteLength)
                    res.title?.let { put("title", it) }
                    res.fileName?.let { put("fileName", it) }
                    res.mimeType?.let { put("mimeType", it) }
                    res.nativeAbsPath?.let { put("nativeAbsPath", it) }
                    res.nativeRelPath?.let { put("nativeRelPath", it) }
                    res.sha256?.let { put("sha256", it) }
                }
                call.resolve(out)
            },
            onError = { message ->
                call.reject(message)
            }
        )
    }

    @PluginMethod
    fun cancelUrlImport(call: PluginCall) {
        HtmlUrlFetcher.cancelAllActive()
        call.resolve()
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim() ?: ""
        val uri = try {
            Uri.parse(rawUrl)
        } catch (_: Exception) {
            call.reject("Invalid URL")
            return
        }
        val scheme = uri.scheme?.lowercase()
        if (scheme != "http" && scheme != "https" && scheme != "mailto") {
            call.reject("Unsupported URL scheme")
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Cannot open URL: ${e.message}")
        }
    }
}
