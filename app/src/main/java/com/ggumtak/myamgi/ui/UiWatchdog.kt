package com.ggumtak.myamgi.ui

enum class WatchdogAction { NONE, WAIT, OFFER_RECOVERY }

fun decideWatchdog(activeOta: Boolean, foreground: Boolean, pageStallMs: Long, busyWrite: Boolean, readMs: Long = 0): WatchdogAction =
    when {
        !activeOta || !foreground -> WatchdogAction.NONE
        busyWrite -> if (pageStallMs >= 15_000) WatchdogAction.WAIT else WatchdogAction.NONE
        maxOf(pageStallMs, readMs) >= 15_000 -> WatchdogAction.OFFER_RECOVERY
        else -> WatchdogAction.NONE
    }

/** Main thread only. Stale renderer callbacks cannot answer a different probe. */
internal class UiWatchdog {
    private var since: Long? = null
    private var probeAt: Long? = null
    private var serial = 0L
    var shown = false
        private set

    fun arm(now: Long) {
        since = now
        if (probeAt != null) probeAt = now
    }

    fun cancel(keepProbe: Boolean = false) {
        since = null
        // WebView cannot retract an evaluation. On pause only its time budget is cancelled.
        if (!keepProbe) {
            probeAt = null
            serial++
        }
    }

    fun probe(now: Long): Long? {
        if (since == null || shown || probeAt != null) return null
        probeAt = now
        return ++serial
    }

    fun answered(token: Long) {
        if (serial == token) probeAt = null
    }

    fun sample(now: Long, activeOta: Boolean, ready: Boolean, engineElapsed: Long, busy: Boolean): WatchdogAction {
        val start = since ?: return WatchdogAction.NONE
        if (shown) return WatchdogAction.NONE
        // A read that began in the background cannot consume the foreground grace period.
        val stalled = if (!ready) now - start else probeAt?.let { now - it } ?: 0
        return decideWatchdog(activeOta, true, stalled, busy, minOf(now - start, engineElapsed)).also {
            if (it != WatchdogAction.NONE) shown = true
        }
    }
}
