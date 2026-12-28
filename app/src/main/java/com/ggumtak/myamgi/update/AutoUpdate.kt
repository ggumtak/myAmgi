package com.ggumtak.myamgi.update

import android.app.ActivityManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.pm.PackageInfoCompat
import com.ggumtak.myamgi.MyAmgiApp
import com.ggumtak.myamgi.host.HostApi
import com.ggumtak.myamgi.provider.MyAmgiProvider
import com.ggumtak.myamgi.sync.SyncForegroundService
import com.ggumtak.myamgi.ui.MainActivity
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Downloads a new app ahead and installs it while nobody uses it. Installing ends the process, so
 * it happens only when no work is under way and none can begin ([HostApi.ifIdle]).
 * Never opens a screen: when Android wants a tap, the download stays for the banner.
 */
internal object AutoUpdate {
    /** From Android 12 an app may update itself without a tap. */
    const val SILENT_SDK = 31
    /** Written by the page. */
    const val PREF = "update.auto"
    const val TRIES = 3
    /** Nights that may end before Android has answered without counting as a try. A download starts over each time. */
    const val STOPS = 7

    private const val JOB = 4103
    private const val DAY_MS = 24L * 60 * 60 * 1000
    private const val WAIT_SECONDS = 60
    private const val INSTALL_SECONDS = 120

    /** What was tried for [build]. [refused]: Android asked for a tap. [stops]: tries given back. */
    data class Record(val build: Int = 0, val tries: Int = 0, val refused: Boolean = false, val stops: Int = 0)

    enum class Step { NOTHING, DOWNLOAD, INSTALL }

    fun step(latest: Int, current: Int, record: Record, downloaded: Boolean, sdk: Int): Step = when {
        latest <= current -> Step.NOTHING
        record.build == latest && (record.refused || record.tries >= TRIES) -> Step.NOTHING
        !downloaded -> Step.DOWNLOAD
        sdk < SILENT_SDK -> Step.NOTHING
        else -> Step.INSTALL
    }

    fun tried(record: Record, build: Int) =
        if (record.build == build) record.copy(tries = record.tries + 1) else Record(build, 1)

    /** Every start, also when switched off: [run] asks. The job survives restarts and updates. */
    fun schedule(context: Context) {
        val jobs = context.getSystemService(JobScheduler::class.java) ?: return
        if (jobs.getPendingJob(JOB) != null) return
        jobs.schedule(
            JobInfo.Builder(JOB, ComponentName(context, AutoUpdateJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                .setRequiresDeviceIdle(true)
                .setRequiresBatteryNotLow(true)
                .setPersisted(true)
                .setPeriodic(DAY_MS)
                .build()
        )
    }

    /** Worker thread. [stopped]: the phone is in use again or the network is gone. */
    fun run(app: MyAmgiApp, stopped: () -> Boolean) {
        val api = app.hostServer?.api ?: return
        if (!api.prefs.bool(PREF, true) || !app.packageManager.canRequestPackageInstalls()) return
        val latest = runCatching { AppUpdater.fetchLatestBlocking() }.getOrNull() ?: return
        // Android can be slow to stop the job.
        val back = { stopped() || inFront() }
        AppUpdater.alone {
            val step = step(latest.build, AppUpdater.current, record(app),
                AppUpdater.downloaded(app, latest) != null, Build.VERSION.SDK_INT)
            if (step == Step.NOTHING) return@alone
            attempt(app, latest.build, back) { count ->
                if (step == Step.DOWNLOAD) {
                    count()
                    AppUpdater.fetch(app, latest) { check(!stopped()) }
                }
                val file = AppUpdater.downloaded(app, latest) ?: return@attempt
                // A file named after a newer build that holds another one would be installed every day.
                if (buildOf(app, file) != latest.build.toLong()) {
                    file.delete()
                    return@attempt
                }
                if (Build.VERSION.SDK_INT < SILENT_SDK) return@attempt
                repeat(TRIES) {
                    if (stopped()) return@attempt
                    if (install(app, api, file, latest.build, back, count)) return@attempt
                    // The banner cannot install while this waits, so give way as soon as someone is back.
                    for (second in 1..WAIT_SECONDS) if (!stopped()) Thread.sleep(1000)
                }
            }
        }
    }

    /**
     * Runs [work], which counts one try at most. Counted before the work, because an install ends the
     * process, and given back when someone came back before Android had answered.
     */
    internal fun attempt(context: Context, build: Int, back: () -> Boolean, work: (count: () -> Unit) -> Unit) {
        val before = record(context)
        var counted = false
        answer = null
        try {
            work {
                if (!counted) save(context, tried(before, build))
                counted = true
            }
        } finally {
            val undecided = answer.let { it == null || it == PackageInstaller.STATUS_FAILURE_ABORTED }
            val now = record(context)
            if (counted && undecided && !now.refused && now.stops < STOPS && back()) save(context, now.copy(tries = (now.tries - 1).coerceAtLeast(0), stops = now.stops + 1))
        }
    }

    /** False when something was under way. True once Android has the update, whatever comes of it. */
    private fun install(
        app: MyAmgiApp, api: HostApi, file: File, build: Int,
        back: () -> Boolean, count: () -> Unit
    ): Boolean {
        // Ask before the whole app is copied. What counts is the same question below.
        if (!unused(app) || api.ifIdle { true } == null) return false
        val session = AppUpdater.stage(app, file)
        var sent = false
        try {
            app.hostPlatform.updates.tryExclusive {
                api.ifIdle {
                    installing = true
                    if (!back() && unused(app)) {
                        count()
                        prefs(app).edit().putInt("installing", build).commit()
                        val done = CountDownLatch(1)
                        waiting = done
                        if (!back()) {
                            AppUpdater.send(app, session, auto = true)
                            sent = true
                            // The process normally ends here, with no write under way.
                            hold(done, back, { AppUpdater.cancel(app, session) })
                        }
                    }
                    true
                } ?: false
            }
        } finally {
            installing = false
            waiting = null
            if (!sent) AppUpdater.abandon(app, session)
        }
        return sent
    }

    /** Returns when Android has answered, when [cancel] could take the install back, or when it takes too long. */
    internal fun hold(done: CountDownLatch, stopped: () -> Boolean, cancel: () -> Boolean, seconds: Int = INSTALL_SECONDS) {
        repeat(seconds) {
            if (done.await(1, TimeUnit.SECONDS) || (stopped() && cancel())) return
        }
        cancel()
    }

    /** Nothing that another app sends now would be stored. */
    @Volatile var installing = false
        private set
    @Volatile internal var waiting: CountDownLatch? = null
    @Volatile private var answer: Int? = null

    /** The answer to an automatic install. Returns whether the download is of no more use. */
    fun finished(context: Context, status: Int, session: Int): Boolean {
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            save(context, record(context).copy(refused = true))
            AppUpdater.abandon(context, session)
        }
        if (status != PackageInstaller.STATUS_SUCCESS) prefs(context).edit().remove("installing").commit()
        answer = status
        waiting?.countDown()
        return spent(status)
    }

    fun spent(status: Int) =
        status != PackageInstaller.STATUS_PENDING_USER_ACTION && status != PackageInstaller.STATUS_FAILURE_ABORTED

    /** Whether closing the app loses nothing on its screens. */
    private fun unused(app: MyAmgiApp): Boolean {
        if (SyncForegroundService.active || MyAmgiProvider.receiving || inFront()) return false
        // A file another app opened. Its copy outlives the activity.
        if (app.hostServer?.api?.opened?.busy == true) return false
        val answer = CompletableFuture<Boolean>()
        Handler(Looper.getMainLooper()).post {
            val activity = app.hostPlatform.activeActivity() as? MainActivity
            if (activity == null) answer.complete(true) else activity.askUnused { answer.complete(it) }
        }
        return runCatching { answer.get(5, TimeUnit.SECONDS) }.getOrDefault(false)
    }

    /**
     * On screen, as Android sees it, without waiting for the main thread. Not the next step, a foreground
     * service: while the app may silence the phone, Android keeps AppFocusCondition bound at that level day and night.
     */
    private fun inFront() = ActivityManager.RunningAppProcessInfo().also(ActivityManager::getMyMemoryState)
        .importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND

    private fun buildOf(context: Context, file: File): Long? =
        context.packageManager.getPackageArchiveInfo(file.path, 0)
            ?.takeIf { it.packageName == context.packageName }?.let(PackageInfoCompat::getLongVersionCode)

    /** True once, at the first opening after an automatic update. */
    fun justUpdated(context: Context): Boolean {
        if (prefs(context).getInt("installing", 0) != AppUpdater.current) return false
        forget(context)
        return true
    }

    fun forget(context: Context) {
        prefs(context).edit().clear().apply()
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences("auto-update", Context.MODE_PRIVATE)

    internal fun record(context: Context) = prefs(context).run {
        Record(getInt("build", 0), getInt("tries", 0), getBoolean("refused", false), getInt("stops", 0))
    }

    private fun save(context: Context, record: Record) {
        prefs(context).edit().putInt("build", record.build).putInt("tries", record.tries)
            .putBoolean("refused", record.refused).putInt("stops", record.stops).commit()
    }
}
