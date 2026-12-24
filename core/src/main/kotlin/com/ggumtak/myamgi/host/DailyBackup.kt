package com.ggumtak.myamgi.host

import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Runs [backup] once the app is up and nobody has used the engine for a moment, so it never competes with
 * opening the app or grading. Every card call reports to [used]; an app left alone sets no timer.
 */
internal class DailyBackup(
    private val log: HostLog,
    private val busy: () -> Boolean,
    private val startMs: Long = START_MS,
    private val idleMs: Long = 5_000,
    private val backup: () -> Unit
) {
    private val worker = ScheduledThreadPoolExecutor(1) { Thread(it, "amgi-daily-backup").apply { isDaemon = true } }
    private val waiting = AtomicBoolean()
    @Volatile private var lastUse = nowMs()
    @Volatile private var next = nowMs() + startMs

    /** When the last attempt failed, or null if it did not. */
    @Volatile var failedAt: Long? = null
        private set

    /** A backup is being made or its time has come. [next] moves on only when it is done. */
    val due: Boolean get() = waiting.get() && nowMs() >= next

    fun used() {
        lastUse = nowMs()
        if (waiting.compareAndSet(false, true)) schedule()
    }

    fun stop() {
        worker.shutdownNow()
    }

    private fun schedule() {
        val at = maxOf(next, lastUse + idleMs)
        runCatching { worker.schedule(::run, (at - nowMs()).coerceAtLeast(0), TimeUnit.MILLISECONDS) }
    }

    private fun run() {
        val now = nowMs()
        if (now < next || now < lastUse + idleMs) return schedule()
        if (busy()) {
            next = now + BUSY_MS
            return schedule()
        }
        next = now + try {
            backup()
            failedAt = null
            AGAIN_MS
        } catch (t: Throwable) {
            failedAt = System.currentTimeMillis()
            log.warn("daily backup failed: ${t.javaClass.simpleName} ${t.message}")
            RETRY_MS
        }
        waiting.set(false)
    }

    private fun nowMs() = System.nanoTime() / 1_000_000

    companion object {
        const val START_MS = 30_000L
        private const val BUSY_MS = 60_000L
        private const val RETRY_MS = 600_000L
        /** The day may have changed, or the first change after an idle day may have come. Looking is cheap. */
        private const val AGAIN_MS = 1_800_000L
    }
}
