package com.ggumtak.myamgi.update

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

    private const val JOB = 4103
    private const val DAY_MS = 24L * 60 * 60 * 1000
    private const val WAIT_SECONDS = 60
    private const val INSTALL_MINUTES = 2L

    /** What was tried for [build]. [refused]: Android asked for a tap. */
    data class Record(val build: Int = 0, val tries: Int = 0, val refused: Boolean = false)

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

    /** Every start. The job survives restarts and updates. */
    fun schedule(context: Context, on: Boolean) {
        val jobs = context.getSystemService(JobScheduler::class.java) ?: return
        if (!on) return jobs.cancel(JOB)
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
        AppUpdater.alone {
            val step = step(latest.build, AppUpdater.current, record(app),
                AppUpdater.downloaded(app, latest) != null, Build.VERSION.SDK_INT)
            if (step == Step.NOTHING) return@alone
            var counted = false
            fun count() {
                if (!counted) save(app, tried(record(app), latest.build))
                counted = true
            }
            if (step == Step.DOWNLOAD) {
                count()
                AppUpdater.fetch(app, latest) { check(!stopped()) }
            }
            val file = AppUpdater.downloaded(app, latest) ?: return@alone
            // A file named after a newer build that holds another one would be installed every day.
            if (buildOf(app, file) != latest.build.toLong()) {
                file.delete()
                return@alone
            }
            if (Build.VERSION.SDK_INT < SILENT_SDK) return@alone
            repeat(TRIES) {
                if (stopped()) return@alone
                if (install(app, api, file, latest.build, stopped, ::count)) return@alone
                // The banner cannot install while this waits, so give way as soon as someone is back.
                for (second in 1..WAIT_SECONDS) if (!stopped()) Thread.sleep(1000)
            }
        }
    }

    /** False when something was under way. True once Android has the update, whatever comes of it. */
    private fun install(
        app: MyAmgiApp, api: HostApi, file: File, build: Int,
        stopped: () -> Boolean, count: () -> Unit
    ): Boolean {
        if (!unused(app)) return false
        val session = AppUpdater.stage(app, file)
        var sent = false
        try {
            app.hostPlatform.updates.tryExclusive {
                api.ifIdle {
                    if (!stopped() && unused(app)) {
                        count()
                        prefs(app).edit().putInt("installing", build).commit()
                        val done = CountDownLatch(1)
                        waiting = done
                        AppUpdater.send(app, session, auto = true)
                        sent = true
                        // The process normally ends here, with no write under way.
                        done.await(INSTALL_MINUTES, TimeUnit.MINUTES)
                    }
                    true
                } ?: false
            }
        } finally {
            waiting = null
            if (!sent) AppUpdater.abandon(app, session)
        }
        return sent
    }

    @Volatile private var waiting: CountDownLatch? = null

    /** The answer to an automatic install. Returns whether the download is of no more use. */
    fun finished(context: Context, status: Int, session: Int): Boolean {
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            save(context, record(context).copy(refused = true))
            AppUpdater.abandon(context, session)
        }
        if (status != PackageInstaller.STATUS_SUCCESS) prefs(context).edit().remove("installing").commit()
        waiting?.countDown()
        return spent(status)
    }

    fun spent(status: Int) =
        status != PackageInstaller.STATUS_PENDING_USER_ACTION && status != PackageInstaller.STATUS_FAILURE_ABORTED

    /** Whether closing the app loses nothing on its screens. */
    private fun unused(app: MyAmgiApp): Boolean {
        if (SyncForegroundService.active) return false
        val answer = CompletableFuture<Boolean>()
        Handler(Looper.getMainLooper()).post {
            val activity = app.hostPlatform.activeActivity() as? MainActivity
            if (activity == null) answer.complete(true) else activity.askUnused { answer.complete(it) }
        }
        return runCatching { answer.get(5, TimeUnit.SECONDS) }.getOrDefault(false)
    }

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

    private fun record(context: Context) = prefs(context).run {
        Record(getInt("build", 0), getInt("tries", 0), getBoolean("refused", false))
    }

    private fun save(context: Context, record: Record) {
        prefs(context).edit().putInt("build", record.build).putInt("tries", record.tries)
            .putBoolean("refused", record.refused).commit()
    }
}
