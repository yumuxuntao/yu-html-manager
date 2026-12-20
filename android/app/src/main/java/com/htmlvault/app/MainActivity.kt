package com.htmlvault.app

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebSettings
import android.webkit.WebView
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebViewClient

class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HtmlIntentBridgePlugin::class.java)
        super.onCreate(savedInstanceState)

        bridge?.webView?.apply {
            settings.apply {
                domStorageEnabled = true
                @Suppress("DEPRECATION")
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                setSupportZoom(true)
                builtInZoomControls = true
                displayZoomControls = false
                useWideViewPort = true
                loadWithOverviewMode = true
            }

            // Recover gracefully if an untrusted heavy Canvas/JS HTML crashes WebView renderer
            webViewClient = object : BridgeWebViewClient(bridge) {
                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?
                ): Boolean {
                    val crashed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        detail?.didCrash() == true
                    } else {
                        true
                    }
                    Log.w(TAG, "WebView render process gone (didCrash=$crashed); recreating activity.")
                    recreate()
                    return true
                }
            }
        }

        handleIncomingIntent(intent, isNewIntent = false)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent, isNewIntent = true)
    }

    private fun handleIncomingIntent(intent: Intent?, isNewIntent: Boolean) {
        if (intent == null) return
        if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
        if (intent.getBooleanExtra(EXTRA_CONSUMED, false)) return

        val action = intent.action
        if (action != Intent.ACTION_VIEW &&
            action != Intent.ACTION_SEND &&
            action != Intent.ACTION_SEND_MULTIPLE
        ) {
            return
        }

        intent.putExtra(EXTRA_CONSUMED, true)
        setIntent(intent)

        val currentReferrer = referrer?.toString()
        HtmlFileVault.getInstance(applicationContext).captureIntentAsync(
            intent = intent,
            activityReferrer = currentReferrer,
            isNewIntent = isNewIntent,
            activity = this
        )
    }

    companion object {
        private const val TAG = "MainActivity"
        private const val EXTRA_CONSUMED = "_hv_consumed"
    }
}
