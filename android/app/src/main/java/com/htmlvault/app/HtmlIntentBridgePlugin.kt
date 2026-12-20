package com.htmlvault.app

import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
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
            notifyListeners("incomingHtml", payload)
        }
    }

    override fun handleOnDestroy() {
        vault.setLiveListener(null)
        HtmlUrlFetcher.cancelAllActive()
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
        try {
            val saved = vault.saveDocRawText(docId, content)
            call.resolve(saved)
        } catch (e: Exception) {
            call.reject("Failed saving vault file: ${e.message}")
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
    fun setFallbackAliasEnabled(call: PluginCall) {
        // Fallback MIME types are merged directly into MainActivity so OS pickers show a single entry.
        call.resolve()
    }

    @PluginMethod
    fun shareHtmlFile(call: PluginCall) {
        val title = call.getString("title") ?: "HTML 文档"
        val rawFileName = call.getString("fileName") ?: "document.html"
        val nativeAbsPath = call.getString("nativeAbsPath")
        val htmlContent = call.getString("html")

        try {
            val shareDir = File(context.cacheDir, "share").apply { mkdirs() }
            val safeName = rawFileName
                .replace(Regex("[^a-zA-Z0-9\\u4e00-\\u9fa5._-]"), "_")
                .ifBlank { "document.html" }
                .let { if (it.contains('.')) it else "$it.html" }
            val outFile = File(shareDir, safeName)

            val sourceFile = nativeAbsPath?.let { vault.resolveInsideVault(it) }
            if (sourceFile != null && sourceFile.exists() && sourceFile.isFile) {
                sourceFile.copyTo(outFile, overwrite = true)
            } else if (htmlContent != null) {
                FileOutputStream(outFile).use { it.write(htmlContent.toByteArray(Charsets.UTF_8)) }
            } else {
                call.reject("Nothing to share")
                return
            }

            val authority = "${context.packageName}.vault.fileprovider"
            val contentUri = FileProvider.getUriForFile(context, authority, outFile)
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/html"
                putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TITLE, title)
                putExtra(Intent.EXTRA_STREAM, contentUri)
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
            }
            context.startActivity(chooser)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Failed sharing HTML file: ${e.message}")
        }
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
                    put("html", res.html)
                    put("finalUrl", res.finalUrl)
                    put("sourceKind", res.sourceKind)
                    res.title?.let { put("title", it) }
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
