package com.ggumtak.myamgi.sync

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.ggumtak.myamgi.R
import com.ggumtak.myamgi.ui.MainActivity

/**
 * Lightweight Android foreground service that keeps the loopback host server and AnkiWeb sync
 * alive at full speed when the user switches to another app or turns off the screen.
 *
 * Lifecycle rule: every `startForegroundService()` is answered by `startForeground()` in
 * [onStartCommand] before the service may stop. The service is therefore never stopped from the
 * outside with `stopService()` (that could beat a pending `startForeground()` and crash the app
 * with `ForegroundServiceDidNotStartInTimeException`). Instead [update] records the wanted state
 * in [wantRunning], and the service reconciles on the main thread: right after each
 * `startForeground()`, and when [update] posts a stop request.
 */
class SyncForegroundService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private var lastStartId: Int = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        val initialStatus = synchronized(lock) { latestStatus }
            ?: intent?.getStringExtra(EXTRA_STATUS)
            ?: DEFAULT_STATUS

        // Always answer the start with startForeground() first, even for a stop request.
        ensureChannel()
        val started = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    buildNotification(initialStatus),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIFICATION_ID, buildNotification(initialStatus))
            }
            true
        } catch (e: Exception) {
            // ForegroundServiceStartNotAllowedException (API 31+) extends IllegalStateException.
            Log.w(TAG, "startForeground failed; sync continues without the notification", e)
            false
        }

        if (!started) {
            synchronized(lock) {
                startPending = false
                if (instance === this) instance = null
            }
            releaseLocks()
            stopSelf(startId)
            return START_NOT_STICKY
        }

        var shouldStop = false
        var refreshedStatus: String? = null
        synchronized(lock) {
            startPending = false
            if (intent?.action == ACTION_STOP || !wantRunning) {
                if (instance === this) instance = null
                shouldStop = true
            } else {
                instance = this
                val current = latestStatus
                if (current != null && current != initialStatus) {
                    refreshedStatus = current
                }
            }
        }

        if (shouldStop) {
            stopSelfCleanly()
        } else {
            acquireLocks()
            refreshedStatus?.let { refresh(it) }
        }
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelfCleanly()
    }

    override fun onDestroy() {
        synchronized(lock) {
            if (instance === this) instance = null
        }
        releaseLocks()
        super.onDestroy()
    }

    /** Main thread. Stops the service when sync is no longer running. */
    private fun reconcile() {
        val shouldStop = synchronized(lock) { !wantRunning && instance === this }
        if (shouldStop) stopSelfCleanly()
    }

    /** Main thread. Updates the ongoing notification text without another start request. */
    private fun refresh(statusText: String?) {
        if (!wantRunning || instance !== this) return
        // Renews the wake lock's timeout: a long media sync must not outlive it.
        acquireLocks()
        runCatching {
            getSystemService(NotificationManager::class.java)
                ?.notify(NOTIFICATION_ID, buildNotification(statusText ?: DEFAULT_STATUS))
        }
    }

    private fun acquireLocks() {
        runCatching {
            val pm = getSystemService(PowerManager::class.java)
            if (pm != null) {
                val wl = wakeLock ?: pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
                    setReferenceCounted(false)
                    wakeLock = this
                }
                wl.acquire(WAKE_LOCK_TIMEOUT_MS)
            }
        }
    }

    private fun releaseLocks() {
        runCatching {
            wakeLock?.let { if (it.isHeld) it.release() }
        }
        wakeLock = null
    }

    /**
     * Leaves the foreground state and stops, but only if no newer start request arrived
     * (`stopSelf(startId)`); a newer request gets its own onStartCommand/startForeground.
     */
    private fun stopSelfCleanly() {
        synchronized(lock) {
            if (instance === this) instance = null
        }
        releaseLocks()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
        stopSelf(lastStartId)
    }

    private fun ensureChannel() {
        if (channelCreated) return
        val mgr = getSystemService(NotificationManager::class.java) ?: return
        if (mgr.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "AnkiWeb 동기화",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "백그라운드에서 AnkiWeb 동기화를 진행하는 동안 상태를 표시합니다."
                setShowBadge(false)
            }
            mgr.createNotificationChannel(channel)
        }
        channelCreated = true
    }

    private fun buildNotification(statusText: String): Notification {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val contentPi = PendingIntent.getActivity(this, 0, launchIntent, piFlags)

        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("myAmgi 동기화 중")
            .setContentText(statusText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(0, 0, true)
            .setContentIntent(contentPi)
            .build()
    }

    companion object {
        private const val TAG = "SyncForegroundService"
        private const val CHANNEL_ID = "myamgi_sync_channel"
        private const val NOTIFICATION_ID = 4102
        private const val ACTION_START = "com.ggumtak.myamgi.sync.START"
        private const val ACTION_STOP = "com.ggumtak.myamgi.sync.STOP"
        private const val EXTRA_STATUS = "status"
        private const val DEFAULT_STATUS = "AnkiWeb과 카드·학습 기록을 맞추는 중…"
        private const val WAKE_LOCK_TAG = "myAmgi:SyncWakeLock"
        private const val WAKE_LOCK_TIMEOUT_MS = 60L * 60L * 1000L

        private val mainHandler = Handler(Looper.getMainLooper())
        private val lock = Any()

        /** What the host wants: true while a collection or media sync runs. */
        @Volatile
        private var wantRunning: Boolean = false

        /** The running service once it is in the foreground (guarded by [lock] on writes). */
        @Volatile
        private var instance: SyncForegroundService? = null

        /** True after `startForegroundService()` succeeds until `onStartCommand()` answers it. */
        private var startPending: Boolean = false

        /** Work that Android was asked to keep alive. */
        val active: Boolean get() = synchronized(lock) { wantRunning || startPending || instance != null }

        /** Most recent status text requested while running or starting (guarded by [lock]). */
        private var latestStatus: String? = null

        /** Avoids redundant `getNotificationChannel()` Binder IPCs once created in this process. */
        @Volatile
        private var channelCreated: Boolean = false

        /**
         * Called from any thread by the host when sync starts, changes phase, or ends.
         * Never throws: when Android refuses a foreground service (e.g. started from the background),
         * the sync simply continues without the notification.
         */
        fun update(context: Context, running: Boolean, statusText: String?) {
            val appCtx = context.applicationContext
            synchronized(lock) {
                wantRunning = running
                if (!running) {
                    latestStatus = null
                    // No stopService(): the service stops itself on the main thread, and only after
                    // any pending startForegroundService() was answered with startForeground().
                    val svc = instance
                    if (svc != null) {
                        mainHandler.post { svc.reconcile() }
                    }
                    return
                }
                latestStatus = statusText?.takeIf { it.isNotBlank() }
                val svc = instance
                if (svc != null) {
                    mainHandler.post { svc.refresh(statusText) }
                    return
                }
                if (startPending) {
                    // A startForegroundService() is already queued; onStartCommand() will read latestStatus.
                    return
                }
                val intent = Intent(appCtx, SyncForegroundService::class.java).apply {
                    action = ACTION_START
                    if (!statusText.isNullOrBlank()) putExtra(EXTRA_STATUS, statusText)
                }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        appCtx.startForegroundService(intent)
                    } else {
                        appCtx.startService(intent)
                    }
                    startPending = true
                } catch (e: Exception) {
                    // ForegroundServiceStartNotAllowedException / IllegalStateException / SecurityException
                    Log.w(TAG, "foreground service not started; sync continues without it", e)
                }
            }
        }
    }
}
