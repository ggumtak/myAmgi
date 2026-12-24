package com.ggumtak.myamgi.update

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.ggumtak.myamgi.BuildConfig
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * In-place [PackageInstaller.Session] updater.
 * Attempts a binary delta rebuild with [ApkPatch] first, falling back to downloading the full
 * Pro APK if no patch is available or verification fails.
 */
object AppUpdater {
    private const val DIR = "update"
    private const val MAX_BYTES = 150L * 1024 * 1024
    const val ACTION_STATUS = "com.ggumtak.myamgi.UPDATE_STATUS"
    internal const val EXTRA_AUTO = "auto"

    private val main = Handler(Looper.getMainLooper())

    /** True while a download/patch/commit runs; a second install request is refused meanwhile. */
    private val inFlight = AtomicBoolean(false)

    val current: Int get() = BuildConfig.VERSION_CODE

    val inProgress: Boolean get() = inFlight.get()

    const val ALREADY_IN_PROGRESS = "이미 업데이트를 내려받는 중입니다."

    fun check(done: (UpdateInfo.Latest?) -> Unit) {
        Thread {
            val latest = runCatching { fetchLatestBlocking() }.getOrNull()
            main.post { done(latest) }
        }.start()
    }

    /**
     * Reads the full APK from release `latest`. Only when it is newer, also reads release
     * `update-files` for delta patches; if that fails, the full APK is used.
     *
     * Throws [IOException] with a Korean message when the GitHub API does not answer 200 (e.g. the
     * unauthenticated rate limit of 60 requests/hour), so the UI shows an error instead of
     * "already up to date".
     */
    fun fetchLatestBlocking(): UpdateInfo.Latest? {
        val latestJson = getText(UpdateInfo.LATEST_URL)
        val apkOnly = UpdateInfo.parse(latestJson) ?: return null
        if (!UpdateInfo.isNewer(apkOnly, current)) return apkOnly
        val updateFilesJson = runCatching { getText(UpdateInfo.UPDATE_FILES_URL) }.getOrNull()
            ?: return apkOnly
        return UpdateInfo.parse(latestJson, updateFilesJson) ?: apkOnly
    }

    fun install(
        activity: Activity,
        latest: UpdateInfo.Latest,
        progress: (Int) -> Unit,
        failed: (String) -> Unit
    ): Boolean = installWithContext(
        context = activity,
        latest = latest,
        progress = { p -> main.post { progress(p) } },
        failed = { err -> main.post { failed(err) } }
    )

    /**
     * Starts the download + install in the background. Returns false when the install permission is
     * missing (the settings screen is opened) or when an update is already in progress ([inProgress];
     * then [failed] is not called, the caller reports [ALREADY_IN_PROGRESS]).
     *
     * Callbacks run directly on the background download thread so thread-safe callers (such as
     * EventBus publishers) avoid bouncing ~100 progress ticks through the main Looper.
     */
    fun installWithContext(
        context: Context,
        latest: UpdateInfo.Latest,
        progress: (Int) -> Unit,
        failed: (String) -> Unit
    ): Boolean {
        if (inFlight.get()) return false
        if (!context.packageManager.canRequestPackageInstalls()) {
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.packageName)
            ).apply {
                if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { context.startActivity(settingsIntent) }
            return false
        }

        if (!inFlight.compareAndSet(false, true)) return false

        val app = context.applicationContext
        try {
            Thread {
                try {
                    val file = fetch(app, latest, progress)

                    if (file == null) {
                        failed("업데이트 다운로드에 실패했습니다.")
                        return@Thread
                    }

                    val ok = runCatching {
                        val id = stage(app, file)
                        send(app, id, auto = false)
                    }.isSuccess
                    if (!ok) {
                        file.delete()
                        failed("업데이트 설치에 실패했습니다.")
                    }
                } finally {
                    inFlight.set(false)
                }
            }.start()
        } catch (t: Throwable) {
            inFlight.set(false)
            throw t
        }
        return true
    }

    fun forgetDownloads(context: Context) {
        File(context.applicationContext.cacheDir, DIR).listFiles()?.forEach { it.deleteRecursively() }
    }

    /** Runs [work] unless a download or install is under way. */
    internal fun alone(work: () -> Unit) {
        if (!inFlight.compareAndSet(false, true)) return
        try { work() } finally { inFlight.set(false) }
    }

    internal fun fetch(context: Context, latest: UpdateInfo.Latest, progress: (Int) -> Unit): File? =
        runCatching { fromPatch(context, latest, progress) }.getOrNull()
            ?: runCatching { fetchApk(context, latest, progress) }.getOrNull()

    /** A complete download from earlier, or null. */
    internal fun downloaded(context: Context, latest: UpdateInfo.Latest): File? =
        File(File(context.cacheDir, DIR), UpdateInfo.fileName(latest.build))
            .takeIf { latest.size > 0L && it.length() == latest.size }

    /** Copies [file] into an install session. Nothing is installed before [send]. */
    internal fun stage(context: Context, file: File): Int {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(file.length())
            if (Build.VERSION.SDK_INT >= 31) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite("base.apk", 0, file.length()).use { out ->
                    file.inputStream().use { it.copyTo(out, 64 * 1024) }
                    session.fsync(out)
                }
            }
            return id
        } catch (t: Throwable) {
            abandon(context, id)
            throw t
        }
    }

    internal fun send(context: Context, id: Int, auto: Boolean) {
        try {
            context.packageManager.packageInstaller.openSession(id).use { session ->
                val intent = Intent(context, UpdateReceiver::class.java).setAction(ACTION_STATUS)
                    .putExtra(EXTRA_AUTO, auto)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                session.commit(PendingIntent.getBroadcast(context, id, intent, flags).intentSender)
            }
        } catch (t: Throwable) {
            abandon(context, id)
            throw t
        }
    }

    internal fun abandon(context: Context, id: Int) {
        runCatching { context.packageManager.packageInstaller.abandonSession(id) }
    }

    /** Asks Android to drop session [id]. False while it is still there: an install that has begun may go on. */
    internal fun cancel(context: Context, id: Int): Boolean {
        abandon(context, id)
        return runCatching { context.packageManager.packageInstaller.getSessionInfo(id) == null }.getOrDefault(false)
    }

    private fun open(url: String): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 15_000
        readTimeout = 30_000
        instanceFollowRedirects = true
        setRequestProperty("Accept", "application/vnd.github+json, */*")
        setRequestProperty("User-Agent", "myAmgi-Android")
    }

    private fun getText(url: String): String {
        val conn = open(url)
        return try {
            val code = conn.responseCode
            if (code != 200) {
                val limited = code == 429 ||
                    (code == 403 && conn.getHeaderField("X-RateLimit-Remaining") == "0")
                throw IOException(
                    if (limited) "GitHub 요청 한도를 넘었습니다. 한 시간쯤 뒤에 다시 확인해 주세요. (HTTP $code)"
                    else "업데이트 정보를 가져오지 못했습니다. (HTTP $code)"
                )
            }
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun fromPatch(context: Context, latest: UpdateInfo.Latest, progress: (Int) -> Unit): File? {
        val patch = UpdateInfo.patchFor(latest, current) ?: return null
        val dir = File(context.cacheDir, DIR).apply { mkdirs() }
        val fileName = UpdateInfo.fileName(latest.build)
        val target = File(dir, fileName)
        if (latest.size > 0L && target.length() == latest.size) return target

        val patchFile = File(dir, "$fileName.patch")
        if (!download(patch.url, patchFile, patch.size, progress)) return null

        val built = File(dir, "$fileName.part")
        val ok = patchFile.inputStream().use {
            ApkPatch.apply(File(context.applicationInfo.sourceDir), it, built)
        }
        patchFile.delete()
        target.delete()
        return if (ok && built.renameTo(target)) target else {
            built.delete()
            null
        }
    }

    private fun fetchApk(context: Context, latest: UpdateInfo.Latest, progress: (Int) -> Unit): File? {
        val dir = File(context.cacheDir, DIR).apply { mkdirs() }
        val fileName = UpdateInfo.fileName(latest.build)
        dir.listFiles()?.filter { it.name != fileName }?.forEach { it.deleteRecursively() }
        val target = File(dir, fileName)
        if (latest.size > 0L && target.length() == latest.size) return target
        return if (download(latest.url, target, latest.size, progress)) target else null
    }

    private fun download(url: String, target: File, size: Long, progress: (Int) -> Unit): Boolean {
        val part = File(target.parentFile, "${target.name}.part")
        val conn = open(url)
        return try {
            if (conn.responseCode != 200) return false
            val total = conn.contentLengthLong.takeIf { it > 0L } ?: size
            if (total > MAX_BYTES) return false
            var done = 0L
            var shown = -2
            conn.inputStream.use { input ->
                part.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        done += n
                        if (done > MAX_BYTES) return false
                        val p = if (total > 0L) (done * 100L / total).toInt() else -1
                        if (p != shown) {
                            shown = p
                            progress(p)
                        }
                    }
                }
            }
            if (total > 0L && done != total) return false
            target.delete()
            part.renameTo(target)
        } finally {
            conn.disconnect()
        }
    }
}
