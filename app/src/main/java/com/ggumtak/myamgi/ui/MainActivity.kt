package com.ggumtak.myamgi.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.ColorInt
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.ggumtak.myamgi.BuildConfig
import com.ggumtak.myamgi.MyAmgiApp
import com.ggumtak.myamgi.reminder.StudyReminder
import com.ggumtak.myamgi.R
import com.ggumtak.myamgi.device.DeviceProfile
import com.ggumtak.myamgi.hanja.HanjaIntegration
import com.ggumtak.myamgi.host.HostApi
import com.ggumtak.myamgi.host.HostServer
import com.ggumtak.myamgi.update.OtaUiUpdater
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.UUID

class MainActivity : AppCompatActivity() {

    private val app: MyAmgiApp
        get() = application as MyAmgiApp

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private lateinit var rootContainer: FrameLayout
    private var webView: WebView? = null
    private var errorOverlay: View? = null

    @Volatile
    private var isInStudyScreen: Boolean = false

    @Volatile
    private var isVolumeKeyStudyEnabled: Boolean = false

    @Volatile
    private var isInputFocused: Boolean = false

    @Volatile
    private var isKeepScreenOnRequested: Boolean = false

    @Volatile
    private var isWebLoaded: Boolean = false

    private val openFileLock = Any()
    private var openFileFlushJob: Job? = null
    @Volatile
    private var pendingOpenFileEvent: JsonObject? = null

    /** Last colours applied to the system bars; reused when the WebView is recreated. */
    @ColorInt
    private var currentBarColor: Int = Color.WHITE
    private var currentBarsLight: Boolean = true
    private var hasAppliedBarStyle: Boolean = false
    private var lastBarWebView: WebView? = null
    private var appliedKeepScreenOn: Boolean = false
    private var appliedHideStatusBar: Boolean = false
    private var lastNightMode: Int = Configuration.UI_MODE_NIGHT_UNDEFINED

    private val mainHandler = Handler(Looper.getMainLooper())

    /** Set by `AndroidShell.uiReady()` once the web UI has mounted; reset on every top-level page load. */
    @Volatile
    private var uiReadySignalled: Boolean = false
    private var bootWatchdogCheckJob: Job? = null
    private var bootWatchdogDialog: AlertDialog? = null
    private val bootWatchdog = Runnable { onBootWatchdogFired() }

    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private val openSingleDocument = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        cb?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    }
    private val openMultiDocument = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        cb?.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    private val reminderPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        refreshReminderStatus()
    }

    fun requestReminderPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            reminderPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun refreshReminderStatus() {
        webView?.evaluateJavascript("window.dispatchEvent(new Event('amgi-reminder-change'))", null)
    }

    private val focusPrefs by lazy { getSharedPreferences("app-focus", MODE_PRIVATE) }
    private var focusDialog: AlertDialog? = null
    private var pendingFocusAccess = false

    private var pendingDownloadUrl: String? = null
    private var pendingDownloadName: String = "export.apkg"
    private val saveExportLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/octet-stream")
    ) { destUri ->
        val srcUrl = pendingDownloadUrl
        val fileName = pendingDownloadName
        pendingDownloadUrl = null
        if (destUri != null && srcUrl != null) {
            copyHostDownloadToUri(srcUrl, destUri, fileName)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val profile = DeviceProfile.current(this)
        val server = app.ensureHostServer()
        val savedTheme = runCatching {
            server?.api?.prefs?.all()?.get("theme")?.jsonPrimitive?.contentOrNull
        }.getOrNull()
        val initialEink = profile.isEink || savedTheme == "eink"
        if (initialEink) {
            setTheme(R.style.Theme_MyAmgi_Eink)
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        } else {
            setTheme(R.style.Theme_MyAmgi)
        }

        super.onCreate(savedInstanceState)
        pendingFocusAccess = savedInstanceState?.getBoolean("pendingFocusAccess") == true

        isVolumeKeyStudyEnabled = runCatching {
            server?.api?.prefs?.bool("study.volumeKeys", profile.defaultVolumeKeyStudy)
        }.getOrNull() ?: profile.defaultVolumeKeyStudy

        // 1. Native edge-to-edge setup; rootContainer consumes systemBars + displayCutout + ime.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    } else {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }

        lastNightMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        val (initialBgHex, initialLightBars) = defaultBarColors(initialEink, savedTheme, resources.configuration)

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            clipToPadding = false
        }
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(rootContainer)

        app.hostPlatform.attachActivity(this)
        registerBackHandler()

        if (server != null) {
            setupWebView(server, initialBgHex, initialLightBars)
            handleIncomingIntent(intent)
        } else {
            applySystemBars(initialBgHex, initialLightBars)
            showStartupErrorOverlay(app.hostStartError)
        }
    }

    /** Shell colours before the page sets its own (via `AndroidShell.setSystemBars`). */
    private fun defaultBarColors(eink: Boolean, savedTheme: String?, config: Configuration): Pair<String, Boolean> {
        val isNight = (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        return when {
            eink -> "#FFFFFF" to true
            savedTheme == "light" -> "#FFFFFF" to true
            savedTheme == "dark" -> "#131F24" to false
            savedTheme == "eink" -> "#FFFFFF" to true
            isNight -> "#131F24" to false
            else -> "#FFFFFF" to true
        }
    }

    /**
     * The manifest handles uiMode/screen/density/fontScale changes itself, so the Activity (and the
     * WebView with the study position and unsaved editor text) survives a system dark-mode switch or
     * split screen. The page follows `prefers-color-scheme` and re-sends its bar colours; until it
     * does, re-apply the shell default for the new night mode when the theme follows the system.
     */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val night = newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK
        if (night != lastNightMode) {
            lastNightMode = night
            val savedTheme = runCatching {
                app.hostServer?.api?.prefs?.all()?.get("theme")?.jsonPrimitive?.contentOrNull
            }.getOrNull()
            val eink = DeviceProfile.current(this).isEink || savedTheme == "eink"
            if (!eink && savedTheme != "light" && savedTheme != "dark") {
                val (bgHex, light) = defaultBarColors(false, savedTheme, newConfig)
                applySystemBars(bgHex, light)
            }
        }
        ViewCompat.requestApplyInsets(rootContainer)
    }

    override fun onResume() {
        super.onResume()
        HanjaIntegration.reviewerResumed(this)
        app.hostPlatform.attachActivity(this)
        webView?.onResume()
        uiScope.launch(Dispatchers.IO) {
            runCatching { StudyReminder(app).onAppOpened() }
        }
        refreshReminderStatus()
        applyStatusBarPreference()
        val onStudy = isInStudyScreen || (webView?.url?.contains("#/study/") == true)
        applyKeepScreenOn(isKeepScreenOnRequested && onStudy)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) AppFocusCondition.foregroundChanged(true)
        if (pendingFocusAccess) {
            pendingFocusAccess = false
            val manager = getSystemService(NotificationManager::class.java)
            if (manager?.isNotificationPolicyAccessGranted == true) setFocusRule(manager, true)
            else Toast.makeText(this, "방해 금지 접근이 허용되지 않았어요.", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onPause() {
        applyKeepScreenOn(false)
        AppFocusCondition.foregroundChanged(false)
        webView?.onPause()
        super.onPause()
    }

    private fun applyKeepScreenOn(enabled: Boolean) {
        if (appliedKeepScreenOn == enabled) return
        appliedKeepScreenOn = enabled
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        AppFocusCondition.foregroundChanged(isTopResumedActivity)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("pendingFocusAccess", pendingFocusAccess)
        super.onSaveInstanceState(outState)
    }

    private fun applyStatusBarPreference() {
        val hide = focusPrefs.getBoolean("hideStatusBar", false)
        if (appliedHideStatusBar == hide) return
        appliedHideStatusBar = hide
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        if (hide) {
            bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(WindowInsetsCompat.Type.statusBars())
        } else {
            bars.show(WindowInsetsCompat.Type.statusBars())
        }
    }

    private fun setFocusRule(manager: NotificationManager, enabled: Boolean): Boolean {
        val saved = runCatching { AppFocusCondition.setEnabled(this, manager, enabled) }.getOrDefault(false)
        if (!saved) Toast.makeText(this, "방해 금지 설정을 저장하지 못했어요.", Toast.LENGTH_SHORT).show()
        return saved
    }

    private fun showFocusDialog() {
        if (isFinishing || isDestroyed || focusDialog?.isShowing == true || !hasWindowFocus()) return
        if (Uri.parse(webView?.url ?: return).fragment != "/settings/display") return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val checked = booleanArrayOf(focusPrefs.getBoolean("hideStatusBar", false),
            runCatching { AppFocusCondition.isEnabled(this, manager) }.getOrDefault(false))
        focusDialog = AlertDialog.Builder(this)
            .setTitle("앱 사용 중 집중 모드")
            .setMultiChoiceItems(arrayOf("상단 상태표시줄 숨기기", "방해 금지 자동 켜기"), checked) { dialog, which, enabled ->
                when {
                    which == 0 -> {
                        focusPrefs.edit().putBoolean("hideStatusBar", enabled).apply()
                        applyStatusBarPreference()
                    }
                    enabled && !manager.isNotificationPolicyAccessGranted -> {
                        dialog.dismiss()
                        AlertDialog.Builder(this)
                            .setTitle("방해 금지 접근 허용")
                            .setMessage("시스템 설정에서 myAmgi를 허용하면 앱을 사용하는 동안 방해 금지가 켜져요. 기기에 설정한 예외는 그대로 적용돼요.")
                            .setNegativeButton("취소", null)
                            .setPositiveButton("설정 열기") { _, _ ->
                                try {
                                    pendingFocusAccess = true
                                    startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
                                } catch (_: ActivityNotFoundException) {
                                    pendingFocusAccess = false
                                    Toast.makeText(this, "이 기기에서 접근 설정을 열 수 없어요.", Toast.LENGTH_SHORT).show()
                                }
                            }.show()
                    }
                    !setFocusRule(manager, enabled) -> (dialog as AlertDialog).listView.setItemChecked(which, !enabled)
                }
            }
            .setPositiveButton("완료", null)
            .setOnDismissListener { focusDialog = null }
            .show()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onDestroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        app.hostPlatform.detachActivity(this)
        cancelBootWatchdog()
        bootWatchdogDialog?.let { runCatching { it.dismiss() } }
        bootWatchdogDialog = null
        focusDialog?.let { runCatching { it.dismiss() } }
        focusDialog = null
        webView?.let { destroyWebView(it) }
        webView = null
        uiScope.cancel()
        super.onDestroy()
    }

    private fun destroyWebView(wv: WebView) {
        rootContainer.removeView(wv)
        runCatching { wv.stopLoading() }
        runCatching { wv.removeJavascriptInterface("AndroidShell") }
        runCatching { wv.destroy() }
    }

    /**
     * The renderer crashed or was killed for memory. Without handling this the whole app (host server
     * and any running sync included) would be killed; instead drop the dead WebView and start a new one.
     */
    private fun recreateWebView(server: HostServer, dead: WebView) {
        cancelBootWatchdog()
        isInStudyScreen = false
        isKeepScreenOnRequested = false
        applyKeepScreenOn(false)
        if (webView === dead) webView = null
        destroyWebView(dead)
        if (isFinishing || isDestroyed) return
        val bgHex = String.format(Locale.ROOT, "#%06X", currentBarColor and 0xFFFFFF)
        val light = currentBarsLight
        rootContainer.post {
            if (isFinishing || isDestroyed || webView != null) return@post
            setupWebView(server, bgHex, light)
            Toast.makeText(this, "화면을 다시 불러왔습니다.", Toast.LENGTH_SHORT).show()
        }
    }

    // --- OTA UI boot watchdog ---

    private fun isUiPage(server: HostServer, url: String?): Boolean {
        val uri = url?.let { runCatching { Uri.parse(it) }.getOrNull() } ?: return false
        if ((uri.host != "127.0.0.1" && uri.host != "localhost") || uri.port != server.port) return false
        val path = uri.path ?: return false
        return path == "/ui" || path.startsWith("/ui/")
    }

    /** Arms only while an OTA bundle is the active UI, and at most once per process. */
    private fun armBootWatchdog(server: HostServer) {
        cancelBootWatchdog()
        if (bootWatchdogShown || uiReadySignalled) return
        bootWatchdogCheckJob = uiScope.launch {
            val active = withContext(Dispatchers.IO) {
                runCatching { server.ui.otaActive() }.getOrDefault(false)
            }
            if (!active || isFinishing || isDestroyed || bootWatchdogShown || uiReadySignalled) return@launch
            mainHandler.postDelayed(bootWatchdog, BOOT_WATCHDOG_MS)
        }
    }

    private fun cancelBootWatchdog() {
        bootWatchdogCheckJob?.cancel()
        bootWatchdogCheckJob = null
        mainHandler.removeCallbacks(bootWatchdog)
    }

    private fun onBootWatchdogFired() {
        val server = app.hostServer ?: return
        if (isFinishing || isDestroyed || uiReadySignalled || bootWatchdogShown) return
        uiScope.launch {
            val active = withContext(Dispatchers.IO) {
                runCatching { server.ui.otaActive() }.getOrDefault(false)
            }
            if (!active || isFinishing || isDestroyed || uiReadySignalled || bootWatchdogShown) return@launch
            bootWatchdogShown = true
            bootWatchdogDialog = AlertDialog.Builder(this@MainActivity)
                .setTitle("화면을 불러오지 못했습니다")
                .setMessage("업데이트된 화면이 시작되지 않습니다. 앱에 들어 있는 기본 화면으로 되돌릴 수 있습니다.")
                .setCancelable(false)
                .setPositiveButton("기본 화면으로 복구") { _, _ ->
                    bootWatchdogDialog = null
                    restoreBuiltInUi(server)
                }
                .setNegativeButton("계속 기다리기") { _, _ ->
                    bootWatchdogDialog = null
                }
                .show()
        }
    }

    private fun restoreBuiltInUi(server: HostServer) {
        uiScope.launch {
            val ok = withContext(Dispatchers.IO) {
                runCatching { OtaUiUpdater.uiOtaDir(this@MainActivity).deleteRecursively() }.getOrDefault(false)
            }
            if (!ok) {
                Toast.makeText(this@MainActivity, "기본 화면으로 되돌리지 못했습니다.", Toast.LENGTH_LONG).show()
            }
            webView?.loadUrl(server.startUrl)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView(server: HostServer, initialBgHex: String, initialLightBars: Boolean) {
        errorOverlay?.let { rootContainer.removeView(it) }
        errorOverlay = null

        val wv = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                textZoom = 100
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
            }
        }

        CookieManager.getInstance().setAcceptCookie(true)

        wv.addJavascriptInterface(AndroidShellBridge(), "AndroidShell")

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                return handleWebUrl(server, url)
            }

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                return if (url == null) false else handleWebUrl(server, url)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (view !== webView) return
                // A new top-level document: it must signal uiReady() again.
                cancelBootWatchdog()
                uiReadySignalled = false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                isWebLoaded = true
                flushPendingOpenFileEvent(server)
                if (view === webView && isUiPage(server, url)) {
                    armBootWatchdog(server)
                }
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                val dead = view ?: return true
                recreateWebView(server, dead)
                return true
            }
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                val mimes = resolveChooserMimeTypes(fileChooserParams.acceptTypes)
                return try {
                    if (fileChooserParams.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        openMultiDocument.launch(mimes)
                    } else {
                        openSingleDocument.launch(mimes)
                    }
                    true
                } catch (_: ActivityNotFoundException) {
                    pendingFileCallback = null
                    filePathCallback.onReceiveValue(null)
                    Toast.makeText(this@MainActivity, "파일 선택기를 열 수 없습니다.", Toast.LENGTH_SHORT).show()
                    false
                }
            }
        }

        wv.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return@setDownloadListener
            if ((uri.host == "127.0.0.1" || uri.host == "localhost") &&
                uri.port == server.port &&
                uri.path == "/api/host/download"
            ) {
                val rawName = uri.getQueryParameter("name")
                    ?: URLUtil.guessFileName(url, contentDisposition, mimeType)
                val safeName = HostApi.safeFileName(rawName)
                pendingDownloadUrl = url
                pendingDownloadName = safeName
                try {
                    saveExportLauncher.launch(safeName)
                } catch (_: ActivityNotFoundException) {
                    pendingDownloadUrl = null
                    Toast.makeText(this@MainActivity, "파일 저장 화면을 열 수 없습니다.", Toast.LENGTH_SHORT).show()
                }
            } else if (url.startsWith("http://") || url.startsWith("https://")) {
                runCatching { app.hostPlatform.openExternal(url) }
            }
        }

        rootContainer.addView(wv)
        webView = wv
        applySystemBars(initialBgHex, initialLightBars)
        // rootContainer + WebView now cover the viewport; drop windowBackground to avoid GPU overdraw.
        window.setBackgroundDrawable(null)
        wv.loadUrl(server.startUrl)
    }

    private fun handleWebUrl(server: HostServer, url: String): Boolean {
        val localPrefix1 = "http://127.0.0.1:${server.port}/"
        val localPrefix2 = "http://localhost:${server.port}/"
        if (url.startsWith(localPrefix1) || url.startsWith(localPrefix2) ||
            url == "http://127.0.0.1:${server.port}" || url == "http://localhost:${server.port}"
        ) {
            return false
        }
        if (url.startsWith("intent://", ignoreCase = true) || url.startsWith("hanja://", ignoreCase = true)) {
            return HanjaIntegration.handleIntentUrl(this, url)
        }
        if (url.startsWith("http://", ignoreCase = true) ||
            url.startsWith("https://", ignoreCase = true) ||
            url.startsWith("mailto:", ignoreCase = true)
        ) {
            runCatching { app.hostPlatform.openExternal(url) }
                .onFailure {
                    Toast.makeText(this, "외부 링크를 열 수 없습니다.", Toast.LENGTH_SHORT).show()
                }
            return true
        }
        return true
    }

    private fun resolveChooserMimeTypes(acceptTypes: Array<String>?): Array<String> {
        if (acceptTypes == null || acceptTypes.isEmpty()) return arrayOf("*/*")
        val cleaned = acceptTypes.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) return arrayOf("*/*")
        val needsWildcard = cleaned.any { type ->
            type == "*/*" ||
                type.startsWith(".") ||
                type.contains("apkg", ignoreCase = true) ||
                type.contains("colpkg", ignoreCase = true) ||
                type.contains("csv", ignoreCase = true) ||
                type.contains("tsv", ignoreCase = true)
        }
        if (needsWildcard) return arrayOf("*/*")
        val validMimes = cleaned.filter { it.contains('/') }
        return if (validMimes.isEmpty()) arrayOf("*/*") else validMimes.toTypedArray()
    }

    private fun copyHostDownloadToUri(srcUrl: String, destUri: Uri, displayName: String) {
        val server = app.hostServer ?: return
        uiScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val parsed = Uri.parse(srcUrl)
                    val rawPath = parsed.getQueryParameter("path")
                    val exportRoot = server.api.exportDir.canonicalFile
                    val directFile = rawPath?.let { File(it).canonicalFile }
                        ?.takeIf { it.parentFile == exportRoot && it.isFile }

                    contentResolver.openOutputStream(destUri)?.use { out ->
                        if (directFile != null) {
                            directFile.inputStream().use { input -> input.copyTo(out, 64 * 1024) }
                        } else {
                            val conn = (URL(srcUrl).openConnection() as HttpURLConnection).apply {
                                connectTimeout = 10_000
                                readTimeout = 30_000
                                setRequestProperty("X-Amgi-Token", server.token)
                            }
                            try {
                                if (conn.responseCode !in 200..299) {
                                    error("다운로드 HTTP ${conn.responseCode}")
                                }
                                conn.inputStream.use { input -> input.copyTo(out, 64 * 1024) }
                            } finally {
                                conn.disconnect()
                            }
                        }
                    } ?: error("저장 경로를 열 수 없습니다.")
                }
            }
            result.onSuccess {
                Toast.makeText(this@MainActivity, "파일을 저장했습니다: $displayName", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                Toast.makeText(this@MainActivity, "파일 저장 실패: ${err.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        val uri = intent.data ?: return
        intent.data = null
        val server = app.hostServer ?: return

        uiScope.launch {
            val staged = withContext(Dispatchers.IO) {
                runCatching {
                    val displayName = queryDisplayName(uri) ?: uri.lastPathSegment ?: "import.apkg"
                    val safeName = HostApi.safeFileName(File(displayName).name)
                    val ext = safeName.substringAfterLast('.', "")
                        .lowercase(Locale.ROOT)
                        .filter { it in 'a'..'z' || it in '0'..'9' }
                        .take(10)
                    server.api.uploadDir.mkdirs()
                    runCatching { server.api.cleanTemp() }
                    val target = File(
                        server.api.uploadDir,
                        "upload-${UUID.randomUUID().toString().take(12)}" + if (ext.isEmpty()) "" else ".$ext"
                    )
                    contentResolver.openInputStream(uri)?.use { input ->
                        target.outputStream().use { out -> input.copyTo(out, 64 * 1024) }
                    } ?: error("파일을 읽을 수 없습니다.")

                    JsonObject(
                        mapOf(
                            "path" to JsonPrimitive(target.absolutePath),
                            "name" to JsonPrimitive(safeName)
                        )
                    )
                }
            }
            staged.onSuccess { payload ->
                synchronized(openFileLock) {
                    pendingOpenFileEvent = payload
                }
                flushPendingOpenFileEvent(server)
            }.onFailure { err ->
                Toast.makeText(this@MainActivity, "파일을 열지 못했습니다: ${err.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun flushPendingOpenFileEvent(server: HostServer) {
        synchronized(openFileLock) {
            if (pendingOpenFileEvent == null || openFileFlushJob?.isActive == true) return
            openFileFlushJob = uiScope.launch(Dispatchers.IO) {
                try {
                    var attempts = 0
                    while (attempts < 50) {
                        val toPublish = synchronized(openFileLock) {
                            val current = pendingOpenFileEvent
                            if (current == null) {
                                openFileFlushJob = null
                                return@launch
                            }
                            if (server.events.subscriberCount > 0) {
                                pendingOpenFileEvent = null
                                current
                            } else {
                                null
                            }
                        }
                        if (toPublish != null) {
                            server.publish("open-file", toPublish)
                            continue
                        }
                        attempts++
                        delay(200)
                    }
                } finally {
                    synchronized(openFileLock) {
                        if (openFileFlushJob === coroutineContext[Job]) {
                            openFileFlushJob = null
                        }
                    }
                }
            }
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return runCatching {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
    }

    private fun registerBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val server = app.hostServer
                val wv = webView
                if (server != null && server.events.subscriberCount > 0) {
                    server.publish(
                        "back",
                        JsonObject(mapOf("time" to JsonPrimitive(System.currentTimeMillis())))
                    )
                } else if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                } else {
                    finish()
                }
            }
        })
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val server = app.hostServer ?: return super.dispatchKeyEvent(event)
        if (StudyKeyRouting.canonicalKeyName(event.keyCode) == null) {
            return super.dispatchKeyEvent(event)
        }

        val onStudy = isInStudyScreen || (webView?.url?.contains("#/study/") == true)
        val keyboardType = if (StudyKeyRouting.isDpadKey(event.keyCode)) {
            event.device?.keyboardType ?: InputDevice.KEYBOARD_TYPE_NONE
        } else {
            InputDevice.KEYBOARD_TYPE_NONE
        }
        val volActive = onStudy && StudyKeyRouting.isVolumeKey(event.keyCode) && isVolumeKeyStudyEnabled

        return when (
            val decision = StudyKeyRouting.decide(
                keyCode = event.keyCode,
                action = event.action,
                onStudy = onStudy,
                keyboardType = keyboardType,
                isInputFocused = isInputFocused,
                isAltPressed = event.isAltPressed,
                isVolumeKeyStudyActive = volActive
            )
        ) {
            StudyKeyRouting.Decision.PassThrough -> super.dispatchKeyEvent(event)
            StudyKeyRouting.Decision.ConsumeOnly -> true
            is StudyKeyRouting.Decision.PublishAndConsume -> {
                publishKeyEvent(server, decision.keyName, event)
                true
            }
        }
    }

    private fun publishKeyEvent(server: HostServer, keyName: String, event: KeyEvent) {
        server.publish(
            "key",
            JsonObject(
                mapOf(
                    "key" to JsonPrimitive(keyName),
                    "keyCode" to JsonPrimitive(event.keyCode),
                    "repeat" to JsonPrimitive(event.repeatCount > 0),
                    "shift" to JsonPrimitive(event.isShiftPressed),
                    "ctrl" to JsonPrimitive(event.isCtrlPressed),
                    "alt" to JsonPrimitive(event.isAltPressed)
                )
            )
        )
    }

    private fun applySystemBars(bgHex: String, isLight: Boolean) {
        val color = runCatching { Color.parseColor(bgHex.trim()) }.getOrDefault(Color.WHITE)
        applySystemBarsColor(color, isLight)
    }

    private fun applySystemBarsColor(@ColorInt color: Int, isLight: Boolean) {
        val wv = webView
        val barsUnchanged = hasAppliedBarStyle && currentBarColor == color && currentBarsLight == isLight
        if (barsUnchanged && lastBarWebView === wv) return

        currentBarColor = color
        currentBarsLight = isLight
        wv?.setBackgroundColor(color)
        lastBarWebView = wv

        if (barsUnchanged) return
        hasAppliedBarStyle = true
        rootContainer.setBackgroundColor(color)

        @Suppress("DEPRECATION")
        run {
            window.statusBarColor = color
            window.navigationBarColor = color
        }

        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = isLight
            isAppearanceLightNavigationBars = isLight
        }
    }

    private fun showStartupErrorOverlay(err: Throwable?) {
        errorOverlay?.let { rootContainer.removeView(it) }
        val pad = dp(20)
        val scroll = ScrollView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        val title = TextView(this).apply {
            text = "myAmgi 로컬 서버를 시작하지 못했습니다"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#111827"))
        }
        val detail = TextView(this).apply {
            val msg = err?.message ?: "알 수 없는 오류"
            text = "앱 내부 서버 시작 중 오류가 발생했습니다.\n\n원인: $msg"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTextColor(Color.parseColor("#374151"))
            setPadding(0, dp(12), 0, dp(16))
            setTextIsSelectable(true)
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.START
        }
        val retryBtn = Button(this).apply {
            text = "다시 시도"
            setOnClickListener {
                val restarted = app.ensureHostServer()
                if (restarted != null) {
                    val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                        Configuration.UI_MODE_NIGHT_YES
                    val eink = DeviceProfile.current(this@MainActivity).isEink
                    val bgHex = when {
                        eink -> "#FFFFFF"
                        isNight -> "#131F24"
                        else -> "#FFFFFF"
                    }
                    setupWebView(
                        restarted,
                        bgHex,
                        eink || !isNight
                    )
                    handleIncomingIntent(intent)
                } else {
                    showStartupErrorOverlay(app.hostStartError)
                }
            }
        }
        val copyBtn = Button(this).apply {
            text = "오류 로그 복사"
            setOnClickListener {
                val report = buildString {
                    append("myAmgi Startup Error\n")
                    append("App: ").append(BuildConfig.APPLICATION_ID)
                        .append(" ").append(BuildConfig.VERSION_NAME)
                        .append(" (").append(BuildConfig.VERSION_CODE).append(")\n")
                    append("Device: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append('\n')
                    append("Android: ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT).append(")\n\n")
                    append(err?.stackTraceToString() ?: "no stacktrace")
                }
                val cm = getSystemService(ClipboardManager::class.java)
                cm?.setPrimaryClip(ClipData.newPlainText("myAmgi 오류 로그", report))
                Toast.makeText(this@MainActivity, "오류 로그를 복사했습니다.", Toast.LENGTH_SHORT).show()
            }
        }
        row.addView(retryBtn)
        row.addView(
            copyBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(8) }
        )

        box.addView(title)
        box.addView(detail)
        box.addView(row)
        scroll.addView(box)
        rootContainer.addView(scroll)
        errorOverlay = scroll
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

    inner class AndroidShellBridge {
        @JavascriptInterface
        fun openFocusSettings() {
            runOnUiThread { showFocusDialog() }
        }

        @JavascriptInterface
        fun setSystemBars(bgHex: String, isLight: Boolean) {
            val parsed = runCatching { Color.parseColor(bgHex.trim()) }.getOrNull() ?: return
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                applySystemBarsColor(parsed, isLight)
            }
        }

        @JavascriptInterface
        fun setStudyState(inStudy: Boolean, volumeKeyStudy: Boolean, isInputFocused: Boolean) {
            this@MainActivity.isInStudyScreen = inStudy
            this@MainActivity.isVolumeKeyStudyEnabled = volumeKeyStudy
            this@MainActivity.isInputFocused = isInputFocused
            if (!inStudy && this@MainActivity.isKeepScreenOnRequested) {
                this@MainActivity.isKeepScreenOnRequested = false
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    applyKeepScreenOn(this@MainActivity.isKeepScreenOnRequested)
                }
            }
        }

        @JavascriptInterface
        fun setStudyState(inStudy: Boolean, volumeKeyStudy: Boolean) {
            setStudyState(inStudy, volumeKeyStudy, false)
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            this@MainActivity.isKeepScreenOnRequested = enabled
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                applyKeepScreenOn(this@MainActivity.isKeepScreenOnRequested)
            }
        }

        /** Called by the web UI after its first successful mount; disarms the OTA boot watchdog. */
        @JavascriptInterface
        fun uiReady() {
            this@MainActivity.uiReadySignalled = true
            runOnUiThread {
                cancelBootWatchdog()
                bootWatchdogDialog?.let { runCatching { it.dismiss() } }
                bootWatchdogDialog = null
            }
        }
    }

    companion object {
        private const val BOOT_WATCHDOG_MS = 15_000L

        /** The boot watchdog dialog is shown at most once per launch (process). */
        @Volatile
        private var bootWatchdogShown: Boolean = false
    }
}
