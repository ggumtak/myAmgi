package com.ggumtak.myamgi.host

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.AssetManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.content.FileProvider
import com.ggumtak.myamgi.BuildConfig
import com.ggumtak.myamgi.hanja.HanjaIntegration
import com.ggumtak.myamgi.reminder.StudyReminder
import com.ggumtak.myamgi.ui.MainActivity
import com.ggumtak.myamgi.update.AppUpdater
import com.ggumtak.myamgi.update.AutoUpdate
import com.ggumtak.myamgi.update.OtaAssetUpdater
import com.ggumtak.myamgi.update.OtaUiUpdater
import com.ggumtak.myamgi.update.UpdateInfo
import com.ggumtak.myamgi.update.UiUpdateCoordinator
import com.ggumtak.myamgi.update.isBlocked
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.io.InputStream
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class AndroidAssetSource(private val assets: AssetManager, private val prefix: String) : AssetSource {
    override fun open(path: String): InputStream? =
        if (path.isEmpty() || path.endsWith("/")) null else runCatching { assets.open(prefix + path) }.getOrNull()
}

class AndroidPlatform(context: Context) : Platform {
    private val app = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var activityRef: WeakReference<Activity>? = null

    @Volatile
    var serverRef: HostServer? = null

    private val ttsLock = Any()
    @Volatile
    private var ttsEngine: TextToSpeech? = null
    @Volatile
    private var ttsReady = false
    private var ttsInitFuture: CompletableFuture<TextToSpeech?>? = null

    @Volatile
    private var cachedApkLatest: UpdateInfo.Latest? = null
    @Volatile
    private var cachedUiAvailable: OtaUiUpdater.Available? = null
    /** A newer UI bundle that needs a newer APK (`minBuild` > this build); never applied. */
    @Volatile
    private var cachedUiNeedsApk: OtaUiUpdater.Available? = null
    @Volatile
    private var isCheckingUpdates = false
    @Volatile
    private var lastUpdateError: String? = null

    fun attachActivity(activity: Activity) {
        activityRef = WeakReference(activity)
    }

    fun detachActivity(activity: Activity) {
        if (activityRef?.get() === activity) {
            activityRef = null
        }
    }

    internal fun activeActivity(): Activity? =
        activityRef?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }

    private val boot by lazy {
        runCatching { Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT) }
            .getOrNull()?.takeIf { it >= 0 }?.toString(16)?.padStart(32, '0')
    }
    override fun bootId(): String = boot ?: super.bootId()
    // Even if the boot count is unavailable, a live process has a stable ID. Include
    // deep sleep in its elapsed time. The ID changes on restart in that case.
    override fun elapsedMs(): Long = android.os.SystemClock.elapsedRealtime()

    override fun info(): PlatformInfo {
        return PlatformInfo(
            platform = "android",
            studyReminders = true,
            autoInstall = Build.VERSION.SDK_INT >= AutoUpdate.SILENT_SDK,
            appVersion = BuildConfig.VERSION_NAME,
            build = BuildConfig.VERSION_CODE,
            flavor = BuildConfig.FLAVOR_NAME,
            device = "${Build.MANUFACTURER} ${Build.MODEL} (Android ${Build.VERSION.RELEASE})"
        )
    }

    override fun share(file: File, name: String) {
        if (!file.isFile) throw HostError(404, "공유할 파일을 찾을 수 없습니다.")
        val safeName = HostApi.safeFileName(name)
        val authority = "${BuildConfig.APPLICATION_ID}.fileprovider"

        val canonicalFile = file.canonicalFile
        val hostTmpDir = File(app.filesDir, "host_data/tmp").canonicalFile
        val uri = if (canonicalFile.path.startsWith(hostTmpDir.path + File.separator)) {
            FileProvider.getUriForFile(app, authority, canonicalFile, safeName)
        } else {
            val shareDir = File(app.cacheDir, "share").apply { mkdirs() }
            val cutoff = System.currentTimeMillis() - 60L * 60L * 1000L
            shareDir.listFiles()?.filter { it.isFile && it.lastModified() < cutoff }?.forEach { it.delete() }

            val staged = File(shareDir, safeName)
            file.copyTo(staged, overwrite = true)
            FileProvider.getUriForFile(app, authority, staged)
        }

        val ext = safeName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"

        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, safeName)
            clipData = ClipData.newRawUri(safeName, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, safeName)
        launchIntent(chooser, "파일 공유 창을 열 수 없습니다.")
    }

    override fun openExternal(url: String) {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        launchIntent(intent, "외부 링크를 열 수 없습니다.")
    }

    private fun launchIntent(intent: Intent, errorMessage: String) {
        val activity = activeActivity()
        try {
            if (activity != null) {
                activity.startActivity(intent)
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                app.startActivity(intent)
            }
        } catch (_: ActivityNotFoundException) {
            throw HostError(502, errorMessage)
        } catch (_: SecurityException) {
            throw HostError(502, errorMessage)
        }
    }

    override fun tts(text: String, lang: String?, rate: Double?) {
        if (text.isBlank()) return
        val engine = ensureTts() ?: throw HostError(503, "음성 읽기 엔진을 초기화할 수 없습니다.")
        val locale = resolveTtsLocale(text, lang)
        synchronized(ttsLock) {
            val langResult = runCatching { engine.setLanguage(locale) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED)
            if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
                runCatching { engine.setLanguage(Locale.getDefault()) }
            }
            val speechRate = (rate ?: 1.0).toFloat().coerceIn(0.25f, 3.0f)
            engine.setSpeechRate(speechRate)
            val status = engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString())
            if (status != TextToSpeech.SUCCESS) {
                throw HostError(500, "음성 읽기를 시작하지 못했습니다.")
            }
        }
    }

    override fun ttsStop() {
        if (ttsEngine == null) return
        synchronized(ttsLock) {
            runCatching { ttsEngine?.stop() }
        }
    }

    private fun ensureTts(): TextToSpeech? {
        ttsEngine?.takeIf { ttsReady }?.let { return it }
        // TextToSpeech delivers its OnInitListener callback on the main Looper; awaiting on the
        // main thread would deadlock until timeout.
        if (Looper.myLooper() == Looper.getMainLooper()) return null

        var startNew = false
        val future: CompletableFuture<TextToSpeech?> = synchronized(ttsLock) {
            ttsEngine?.takeIf { ttsReady }?.let { return it }
            ttsInitFuture?.let { return@synchronized it }

            runCatching { ttsEngine?.shutdown() }
            ttsEngine = null
            ttsReady = false
            val f = CompletableFuture<TextToSpeech?>()
            ttsInitFuture = f
            startNew = true
            f
        }

        if (startNew) {
            val posted = mainHandler.post {
                var created: TextToSpeech? = null
                try {
                    created = TextToSpeech(app) { status ->
                        val ok = (status == TextToSpeech.SUCCESS)
                        val engine = if (ok) created else null
                        val stale = synchronized(ttsLock) {
                            if (ttsInitFuture === future) {
                                ttsInitFuture = null
                                if (engine != null) {
                                    ttsEngine = engine
                                    ttsReady = true
                                }
                                false
                            } else {
                                true
                            }
                        }
                        if (!ok || stale) {
                            runCatching { created?.shutdown() }
                            future.complete(null)
                        } else {
                            future.complete(engine)
                        }
                    }
                } catch (_: Throwable) {
                    synchronized(ttsLock) {
                        if (ttsInitFuture === future) ttsInitFuture = null
                    }
                    runCatching { created?.shutdown() }
                    future.complete(null)
                }
            }
            if (!posted) {
                synchronized(ttsLock) {
                    if (ttsInitFuture === future) ttsInitFuture = null
                }
                future.complete(null)
            }
        }

        return try {
            future.get(5, TimeUnit.SECONDS)
        } catch (_: Throwable) {
            synchronized(ttsLock) {
                if (ttsInitFuture === future) ttsInitFuture = null
            }
            null
        }
    }

    private fun resolveTtsLocale(text: String, lang: String?): Locale {
        if (!lang.isNullOrBlank()) {
            return Locale.forLanguageTag(lang.trim())
        }
        var hasHangul = false
        var hasKana = false
        var hasCjk = false
        for (ch in text) {
            when {
                ch in '\uAC00'..'\uD7A3' || ch in '\u1100'..'\u11FF' || ch in '\u3130'..'\u318F' -> hasHangul = true
                ch in '\u3040'..'\u309F' || ch in '\u30A0'..'\u30FF' -> hasKana = true
                ch in '\u4E00'..'\u9FFF' -> hasCjk = true
            }
        }
        return when {
            hasKana -> Locale.JAPANESE
            hasHangul -> Locale.KOREAN
            hasCjk -> Locale.JAPANESE
            else -> Locale.US
        }
    }

    override fun clipboardWrite(text: String) {
        val latch = CountDownLatch(1)
        var failure: Throwable? = null
        val writeTask = Runnable {
            try {
                val cm = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("myAmgi", text))
            } catch (t: Throwable) {
                failure = t
            } finally {
                latch.countDown()
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            writeTask.run()
        } else {
            mainHandler.post(writeTask)
            latch.await(2, TimeUnit.SECONDS)
        }
        failure?.let { throw HostError(500, "클립보드에 복사하지 못했습니다.", it.message, it) }
    }

    override fun exit() {
        mainHandler.post {
            val activity = activeActivity()
            if (activity != null) {
                activity.finishAndRemoveTask()
            }
        }
    }

    override fun hanjaLookup(text: String, sentence: String?) {
        val uriBuilder = Uri.Builder()
            .scheme("hanja")
            .authority("lookup")
            .appendQueryParameter("q", text)
        if (!sentence.isNullOrBlank()) {
            uriBuilder.appendQueryParameter("s", sentence)
        }
        val intent = Intent(Intent.ACTION_VIEW, uriBuilder.build()).apply {
            `package` = HanjaIntegration.HANJA_PACKAGE
            addCategory(Intent.CATEGORY_BROWSABLE)
        }
        val activity = activeActivity()
        try {
            if (activity != null) {
                HanjaIntegration.launchLookup(activity, intent)
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                app.startActivity(intent)
            }
        } catch (_: ActivityNotFoundException) {
            showHanjaMissingToast()
            throw HostError(404, "한자 바로보기 앱이 설치되어 있지 않습니다.", "hanja-not-installed")
        } catch (_: SecurityException) {
            showHanjaMissingToast()
            throw HostError(404, "한자 바로보기 앱이 설치되어 있지 않습니다.", "hanja-not-installed")
        }
    }

    private fun showHanjaMissingToast() {
        mainHandler.post {
            Toast.makeText(
                app,
                "한자 바로보기 앱(com.ggumtak.hanja)이 설치되어 있지 않습니다.",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    override fun hanjaTapScript(): String = HanjaIntegration.loadTapScript(app).second

    private val reminder by lazy { StudyReminder(app) }

    override fun reminderStatus(): JsonObject = jsonOf(
        "enabled" to reminder.enabled,
        "minuteOfDay" to reminder.minuteOfDay,
        "allowed" to reminder.allowed
    )

    override fun setReminder(enabled: Boolean, minuteOfDay: Int): JsonObject {
        val turningOn = enabled && !reminder.enabled
        reminder.configure(enabled, minuteOfDay)
        if (turningOn && !reminder.allowed) {
            mainHandler.post { (activeActivity() as? MainActivity)?.requestReminderPermission() }
        }
        return reminderStatus()
    }

    override fun openReminderSettings() {
        launchIntent(reminder.settingsIntent(), "기기 알림 설정을 열 수 없습니다.")
    }

    internal val filesRoot by lazy { app.filesDir }
    internal val updates by lazy {
        UiUpdateCoordinator(filesRoot) {
            clearUiLocked()
            serverRef?.invalidateCardFrame()
        }
    }

    private fun admitted(work: () -> JsonObject): JsonObject = updates.tryExclusive(work)
        ?: jsonOf("started" to false, "applied" to false, "inProgress" to true)

    private fun clearUiLocked() {
        cachedUiAvailable = null
        cachedUiNeedsApk = null
    }

    private fun refreshCandidatesLocked() {
        val candidate = cachedUiAvailable ?: cachedUiNeedsApk ?: return
        val allowed = runCatching {
            !isBlocked(candidate.version, updates.floorLocked()) &&
                UiBundle.compareVersions(candidate.version, serverRef?.ui?.version() ?: "0") > 0
        }.getOrDefault(false)
        if (!allowed) clearUiLocked()
    }

    override fun updateStatus(): JsonObject = admitted { buildUpdatePayload() }
    override fun updateCheck(): JsonObject = admitted { checkLocked() }
    override fun updateApply(): JsonObject = admitted { applyLocked() }

    private fun checkLocked(): JsonObject {
        isCheckingUpdates = true
        lastUpdateError = null
        try {
            val currentUi = updates.pending?.version ?: serverRef?.ui?.version()
            val (apkRes, uiRes) = runBlocking {
                coroutineScope {
                    val apkDeferred = async(Dispatchers.IO) {
                        runCatching { AppUpdater.fetchLatestBlocking() }
                    }
                    val uiDeferred = async(Dispatchers.IO) {
                        runCatching { OtaUiUpdater.checkLocked(currentUi, updates.floorLocked()) }
                    }
                    // Keep legacy OTA assets (e.g. hanja/anki-tap.js) fresh in parallel.
                    val assetDeferred = async(Dispatchers.IO) {
                        runCatching { OtaAssetUpdater.checkAndUpdate(app) }
                    }
                    val apk = apkDeferred.await()
                    val ui = uiDeferred.await()
                    assetDeferred.await()
                    apk to ui
                }
            }

            cachedApkLatest = apkRes
                .onFailure { lastUpdateError = it.message }
                .getOrNull()

            val uiResult = uiRes
                .onFailure { if (lastUpdateError == null) lastUpdateError = it.message }
                .getOrNull()
            cachedUiAvailable = uiResult?.takeIf { !it.needsNewerApp }
            cachedUiNeedsApk = uiResult?.takeIf { it.needsNewerApp }
        } finally {
            isCheckingUpdates = false
        }
        return buildUpdatePayload()
    }

    private fun applyLocked(): JsonObject {
        refreshCandidatesLocked()
        val hasUi = cachedUiAvailable != null || updates.pending != null
        if (!AppUpdater.inProgress && UpdateInfo.needsCheckBeforeApply(cachedApkLatest, AppUpdater.current, hasUi)) {
            checkLocked()
        }

        // An APK newer than the installed build always wins (it also carries the newest built-in UI);
        // otherwise fall through to the OTA UI bundle.
        val apkLatest = cachedApkLatest
        val apkAvailable = apkLatest != null && UpdateInfo.isNewer(apkLatest, AppUpdater.current)
        if (AppUpdater.inProgress) {
            return buildUpdatePayload(started = false, message = AppUpdater.ALREADY_IN_PROGRESS)
        }
        if (apkAvailable) {
            if (!app.packageManager.canRequestPackageInstalls()) {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + app.packageName)
                )
                runCatching { launchIntent(permIntent, "설치 권한 화면을 열 수 없습니다.") }
                return buildUpdatePayload(
                    needsPermission = true,
                    message = "'출처를 알 수 없는 앱 설치' 권한을 허용한 뒤 다시 눌러 주세요."
                )
            }

            val events = serverRef?.events
            events?.publish("progress", jsonOf("op" to "update", "phase" to "start"))
            val started = AppUpdater.installWithContext(
                context = activeActivity() ?: app,
                latest = apkLatest,
                progress = { pct ->
                    events?.publish(
                        "progress",
                        jsonOf(
                            "op" to "update",
                            "phase" to "running",
                            "kind" to "apk",
                            "current" to pct.coerceAtLeast(0),
                            "total" to 100
                        )
                    )
                },
                failed = { err ->
                    lastUpdateError = err
                    events?.publish(
                        "progress",
                        jsonOf("op" to "update", "phase" to "error", "error" to err)
                    )
                }
            )
            if (!started && AppUpdater.inProgress) {
                return buildUpdatePayload(started = false, message = AppUpdater.ALREADY_IN_PROGRESS)
            }
            return buildUpdatePayload(started = started)
        }

        updates.pending?.let {
            return buildUpdatePayload(started = true, applied = true, reloadRequired = true,
                overrideKind = "ui", overrideVersion = it.version)
        }
        val uiAvail = cachedUiAvailable
        if (uiAvail != null) {
            val events = serverRef?.events
            events?.publish("progress", jsonOf("op" to "update", "phase" to "start"))
            return try {
                val appliedVersion = OtaUiUpdater.applyLocked(
                    coordinator = updates,
                    context = app,
                    currentUiVersion = { serverRef?.ui?.version() },
                    expected = uiAvail,
                    onProgress = { pct ->
                        events?.publish(
                            "progress",
                            jsonOf(
                                "op" to "update",
                                "phase" to "running",
                                "kind" to "ui",
                                "current" to pct,
                                "total" to 100
                            )
                        )
                    }
                )
                runCatching { runBlocking { OtaAssetUpdater.checkAndUpdate(app) } }
                cachedUiAvailable = null
                events?.publish("progress", jsonOf("op" to "update", "phase" to "done"))
                buildUpdatePayload(
                    started = true,
                    applied = true,
                    reloadRequired = true,
                    overrideKind = "ui",
                    overrideVersion = appliedVersion
                )
            } catch (t: Throwable) {
                val msg = t.message ?: "UI OTA 업데이트 실패"
                lastUpdateError = msg
                events?.publish(
                    "progress",
                    jsonOf("op" to "update", "phase" to "error", "error" to msg)
                )
                throw HostError(502, msg, null, t)
            }
        }

        return buildUpdatePayload()
    }

    private fun buildUpdatePayload(
        started: Boolean = false,
        applied: Boolean = false,
        reloadRequired: Boolean = false,
        needsPermission: Boolean = false,
        message: String? = null,
        overrideKind: String? = null,
        overrideVersion: String? = null
    ): JsonObject {
        refreshCandidatesLocked()
        val currentUiVersion = serverRef?.ui?.version()
        val apkLatest = cachedApkLatest
        val apkAvailable = apkLatest != null && UpdateInfo.isNewer(apkLatest, AppUpdater.current)
        val pending = updates.pending
        val uiAvail = cachedUiAvailable
        val uiVersion = pending?.version ?: uiAvail?.version
        val uiAvailable = uiVersion != null
        val patch = if (apkAvailable) UpdateInfo.patchFor(apkLatest, AppUpdater.current) else null
        val uiNeedsApk = cachedUiNeedsApk

        val kind = overrideKind ?: when {
            apkAvailable -> "apk"
            uiAvailable -> "ui"
            else -> "none"
        }
        val available = apkAvailable || uiAvailable
        val targetVersion = overrideVersion ?: when {
            apkAvailable -> "1.0.${apkLatest.build}"
            uiVersion != null -> uiVersion
            else -> BuildConfig.VERSION_NAME
        }
        val sizeBytes = when {
            apkAvailable -> patch?.size ?: apkLatest.size
            pending != null -> 0L
            uiAvail != null -> uiAvail.sizeBytes
            else -> 0L
        }

        val map = linkedMapOf<String, JsonElement>(
            "supported" to JsonPrimitive(true),
            "checking" to JsonPrimitive(isCheckingUpdates),
            "available" to JsonPrimitive(available),
            "kind" to JsonPrimitive(kind),
            "version" to JsonPrimitive(targetVersion),
            "currentVersion" to JsonPrimitive(BuildConfig.VERSION_NAME),
            "uiVersion" to (currentUiVersion?.let { JsonPrimitive(it) } ?: JsonNull),
            "remoteUiVersion" to (uiVersion?.let { JsonPrimitive(it) } ?: JsonNull),
            "apkAvailable" to JsonPrimitive(apkAvailable),
            "uiAvailable" to JsonPrimitive(uiAvailable),
            "sizeBytes" to JsonPrimitive(sizeBytes.coerceAtLeast(0L)),
            "isDeltaPatch" to JsonPrimitive(patch != null),
            "started" to JsonPrimitive(started),
            "applied" to JsonPrimitive(applied),
            "reloadRequired" to JsonPrimitive(reloadRequired || (pending != null && !apkAvailable)),
            "needsPermission" to JsonPrimitive(needsPermission),
            "inProgress" to JsonPrimitive(AppUpdater.inProgress),
            "uiNeedsApk" to JsonPrimitive(uiNeedsApk != null),
            "uiMinBuild" to (uiNeedsApk?.minBuild?.let { JsonPrimitive(it) } ?: JsonNull),
            "error" to (lastUpdateError?.let { JsonPrimitive(it) } ?: JsonNull)
        )
        val effectiveMessage = message ?: if (uiNeedsApk != null && !apkAvailable) {
            "새 화면(${uiNeedsApk.version})은 앱 업데이트(빌드 ${uiNeedsApk.minBuild} 이상)가 필요합니다. 새 앱이 올라오면 함께 설치됩니다."
        } else {
            null
        }
        if (!effectiveMessage.isNullOrBlank()) {
            map["message"] = JsonPrimitive(effectiveMessage)
        }
        return JsonObject(map)
    }

    override fun onSyncRunningChanged(running: Boolean, statusText: String?) {
        com.ggumtak.myamgi.sync.SyncForegroundService.update(app, running, statusText)
    }

    fun shutdown() {
        com.ggumtak.myamgi.sync.SyncForegroundService.update(app, false, null)
        val pending = synchronized(ttsLock) {
            val f = ttsInitFuture
            ttsInitFuture = null
            runCatching { ttsEngine?.stop() }
            runCatching { ttsEngine?.shutdown() }
            ttsEngine = null
            ttsReady = false
            f
        }
        pending?.complete(null)
    }

    private fun jsonOf(vararg pairs: Pair<String, Any?>): JsonObject =
        JsonObject(pairs.associate { (k, v) -> k to toJson(v) })

    private fun toJson(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is JsonElement -> v
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        else -> JsonPrimitive(v.toString())
    }
}
