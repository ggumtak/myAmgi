package com.ggumtak.myamgi.ui

import org.junit.Assert.*
import org.junit.Test

class UiWatchdogTest {
    @Test fun offersRecoveryOnlyForStalledForegroundOta() {
        assertEquals(WatchdogAction.NONE, decideWatchdog(false, true, 60_000, false))
        assertEquals(WatchdogAction.NONE, decideWatchdog(true, false, 60_000, false))
        assertEquals(WatchdogAction.NONE, decideWatchdog(true, true, 14_999, false))
        assertEquals(WatchdogAction.WAIT, decideWatchdog(true, true, 15_000, true))
        assertEquals(WatchdogAction.OFFER_RECOVERY, decideWatchdog(true, true, 15_000, false))
        val watch = UiWatchdog()
        watch.arm(0)
        val old = watch.probe(10)!!
        assertNull(watch.probe(12))
        watch.cancel(keepProbe = true)
        watch.arm(30000)
        assertNull(watch.probe(31000))
        assertEquals(WatchdogAction.NONE, watch.sample(31000, true, true, 0, false))
        watch.cancel()
        assertEquals(WatchdogAction.NONE, watch.sample(50000, true, true, 50000, false))
        watch.arm(50000)
        val current = watch.probe(50000)!!
        watch.answered(old)
        assertNull(watch.probe(55000))
        assertEquals(WatchdogAction.NONE, watch.sample(55000, true, true, 50000, false))
        watch.answered(current)
        assertNotNull(watch.probe(56000))
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(71000, true, true, 0, false))
        watch.cancel()
        watch.arm(80000)
        assertEquals(WatchdogAction.NONE, watch.sample(99000, true, false, 0, false))
        fun stalled(ready: Boolean, busy: Boolean) = UiWatchdog().run {
            arm(100)
            sample(15100, true, ready, if (ready) 20000 else 0, busy)
        }
        assertEquals(WatchdogAction.WAIT, stalled(true, true))
        assertEquals(WatchdogAction.WAIT, stalled(false, true))
        assertEquals(WatchdogAction.OFFER_RECOVERY, stalled(true, false))
        assertEquals(WatchdogAction.OFFER_RECOVERY, stalled(false, false))
    }
}
