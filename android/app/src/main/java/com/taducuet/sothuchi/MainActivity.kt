package com.taducuet.sothuchi

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var pageLoaded = false
    private var pendingRoute: String? = null
    private var pendingSharedPair: Pair<String, String>? = null
    private var receiverRegistered = false
    private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null

    private val postNotificationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { _ ->
        notifyWebViewResume()
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val callback = pendingFilePathCallback
        pendingFilePathCallback = null
        if (callback == null) return@registerForActivityResult
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    private val newBankNotifReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == NotificationHelper.ACTION_NEW_BANK_NOTIFICATION) {
                notifyWebViewNewNotifications()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#000000"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        rootContainer.addView(webView)
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        applySystemBarTheme("dark")

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebAssetsPathHandler(applicationContext))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        webView.addJavascriptInterface(AndroidLedgerBridge(this), "AndroidLedgerBridge")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                pendingFilePathCallback?.onReceiveValue(null)
                pendingFilePathCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    pendingFilePathCallback = null
                    false
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url
                if (url.host == ASSET_HOST) {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                    true
                } catch (_: Exception) {
                    true
                }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                pageLoaded = true
                flushPendingNavigationAndShares()
                notifyWebViewNewNotifications()
            }
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    webView.evaluateJavascript(
                        "(function(){ return Boolean(window.__handleAndroidBack && window.__handleAndroidBack()); })()",
                    ) { result ->
                        if (result != "true") {
                            isEnabled = false
                            onBackPressedDispatcher.onBackPressed()
                        }
                    }
                }
            },
        )

        NotificationHelper.ensureChannel(applicationContext)
        NotificationHelper.ensureDailyReminderChannel(applicationContext)
        DailyReminderScheduler.rescheduleFromPrefs(applicationContext)

        captureIntentExtras(intent)
        webView.loadUrl("https://$ASSET_HOST/")
    }

    override fun onStart() {
        super.onStart()
        if (!receiverRegistered) {
            ContextCompat.registerReceiver(
                this,
                newBankNotifReceiver,
                IntentFilter(NotificationHelper.ACTION_NEW_BANK_NOTIFICATION),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            receiverRegistered = true
        }
    }

    override fun onStop() {
        super.onStop()
        if (receiverRegistered) {
            try {
                unregisterReceiver(newBankNotifReceiver)
            } catch (_: IllegalArgumentException) {
                // Ignore if already unregistered
            }
            receiverRegistered = false
        }
    }

    override fun onResume() {
        super.onResume()
        notifyWebViewResume()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureIntentExtras(intent)
        if (pageLoaded) {
            flushPendingNavigationAndShares()
        }
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    fun requestPostNotificationPermission(permission: String) {
        postNotificationLauncher.launch(permission)
    }

    fun notifyWebViewNewNotifications() {
        if (!pageLoaded) return
        webView.evaluateJavascript(
            "window.__onAndroidNotificationsAvailable && window.__onAndroidNotificationsAvailable();",
            null,
        )
    }

    private fun notifyWebViewResume() {
        if (!pageLoaded) return
        webView.evaluateJavascript(
            "window.__onAndroidResume && window.__onAndroidResume();",
            null,
        )
    }

    fun applySystemBarTheme(theme: String) {
        val isLight = theme == "light"
        val bgColor = Color.parseColor(if (isLight) "#F5F5F7" else "#000000")
        rootContainer.setBackgroundColor(bgColor)
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = bgColor
        val insetsController = WindowCompat.getInsetsController(window, window.decorView)
        insetsController.isAppearanceLightStatusBars = isLight
        insetsController.isAppearanceLightNavigationBars = isLight
    }

    private fun captureIntentExtras(intent: Intent?) {
        if (intent == null) return
        val route = intent.getStringExtra(NotificationHelper.EXTRA_ROUTE)
        if (!route.isNullOrBlank()) {
            pendingRoute = route
            intent.removeExtra(NotificationHelper.EXTRA_ROUTE)
        }
        if (intent.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val sharedSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
            if (sharedSubject.isNotBlank() || sharedText.isNotBlank()) {
                pendingSharedPair = sharedSubject to sharedText
            }
        }
    }

    private fun flushPendingNavigationAndShares() {
        pendingRoute?.let { route ->
            pendingRoute = null
            val routeJson = JSONObject.quote(route)
            webView.evaluateJavascript(
                "window.__navigateFromAndroid && window.__navigateFromAndroid($routeJson);",
                null,
            )
        }
        pendingSharedPair?.let { (title, text) ->
            pendingSharedPair = null
            val titleJson = JSONObject.quote(title)
            val textJson = JSONObject.quote(text)
            webView.evaluateJavascript(
                "window.__ingestSharedTextFromAndroid && window.__ingestSharedTextFromAndroid($titleJson, $textJson);",
                null,
            )
        }
    }

    private class WebAssetsPathHandler(private val context: Context) : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            val normalized = path.trimStart('/')
            val assetSubPath = when {
                normalized.isEmpty() || normalized in SPA_ROUTES -> "index.html"
                else -> normalized
            }
            return try {
                val stream = context.assets.open("www/$assetSubPath")
                WebResourceResponse(mimeTypeFor(assetSubPath), "UTF-8", stream)
            } catch (_: Exception) {
                if (!assetSubPath.contains('.')) {
                    try {
                        WebResourceResponse("text/html", "UTF-8", context.assets.open("www/index.html"))
                    } catch (_: Exception) {
                        null
                    }
                } else {
                    null
                }
            }
        }

        private fun mimeTypeFor(filePath: String): String {
            return when (filePath.substringAfterLast('.', "").lowercase()) {
                "html" -> "text/html"
                "js", "mjs" -> "application/javascript"
                "css" -> "text/css"
                "webmanifest", "json" -> "application/manifest+json"
                "png" -> "image/png"
                "svg" -> "image/svg+xml"
                "jpg", "jpeg" -> "image/jpeg"
                "ico" -> "image/x-icon"
                "woff2" -> "font/woff2"
                else -> "application/octet-stream"
            }
        }
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private val SPA_ROUTES = setOf("review", "analytics", "wallets", "budgets", "settings")
    }
}
