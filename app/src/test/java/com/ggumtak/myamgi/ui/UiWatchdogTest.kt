package com.ggumtak.myamgi.ui

import org.junit.Assert.*
import org.junit.Test

class UiWatchdogTest {
    @Test fun waitDoesNotSurviveFinishingTheActivity() {
        assertTrue(activityBody("armWatchdog").contains("uiLaunch.declinedRecovery"))
        fun launch(store: androidx.lifecycle.ViewModelStore) =
            androidx.lifecycle.ViewModelProvider(store, androidx.lifecycle.ViewModelProvider.NewInstanceFactory())[UiLaunch::class.java]
        val first = androidx.lifecycle.ViewModelStore()
        val ota = com.ggumtak.myamgi.update.UiIdentity("2.0.96", "a".repeat(64), "pro", 96)
        launch(first).declinedRecovery = ota
        assertEquals(ota, launch(first).declinedRecovery) // configuration change
        first.clear()
        assertNull(launch(androidx.lifecycle.ViewModelStore()).declinedRecovery)
    }

    @Test fun firstLoadWaitsForExclusiveCollectionWorkOnly() {
        val load = activityBody("loadWhenReady").substringBefore("wv.loadUrl")
        assertTrue(load.contains("collectionExclusive"))
        assertFalse(load.contains("busyWrite"))
    }

    // The local JVM has no Android renderer. Check WebView callback wiring in addition to the timer tests.
    private fun activityBody(name: String) = java.io.File("src/main/java/com/ggumtak/myamgi/ui/MainActivity.kt")
        .readText().substringAfter("fun $name(").substringBefore("\n    }")

    @Test fun rendererReplacementNeverWaitsForSync() {
        val resume = activityBody("resumeRenderer")
        assertTrue(resume.contains("setupWebView("))
        assertFalse(resume.contains("busyWrite"))
    }

    @Test fun sameDocumentHistoryCannotCancelRecovery() {
        val history = activityBody("doUpdateVisitedHistory").substringBefore("override fun onRenderProcessGone")
        assertTrue(history.contains("!isUiPage(server, url)"))
        assertFalse(history.contains("armWatchdog()"))
    }

    @Test fun dismissingWaitOnlyDoesNotDeclineRecovery() {
        val watch = UiWatchdog()
        watch.arm(0)
        assertEquals(WatchdogAction.WAIT, watch.sample(15000, true, false, 0, true))
        watch.waitDuringWrite()
        assertEquals(WatchdogAction.NONE, watch.sample(17000, true, false, 0, true))
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(19000, true, false, 0, false))
    }

    @Test fun responsiveWritesNeverConsumeTheOneWarning() {
        val watch = UiWatchdog()
        watch.arm(0)
        for (now in 0L..60_000L step 2000L) {
            watch.answered(watch.probe(now)!!)
            assertEquals(WatchdogAction.NONE, watch.sample(now, true, true, now, true))
        }
        watch.probe(60_000)
        assertEquals(WatchdogAction.NONE, watch.sample(74_999, true, true, 74_999, true))
        assertEquals(WatchdogAction.WAIT, watch.sample(75_000, true, true, 75_000, true))
        watch.cancel()
        watch.arm(80_000)
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(100_000, true, true, 20_000, false))
    }

    @Test fun waitCanUpgradeAndRecoveryCanRetryUntilThePageAnswers() {
        val watch = UiWatchdog()
        watch.arm(0)
        val token = watch.probe(0)!!
        assertEquals(WatchdogAction.WAIT, watch.sample(15000, true, true, 0, true))
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(17000, true, true, 0, false))
        assertEquals(WatchdogAction.WAIT, watch.sample(19000, true, true, 0, true))
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(21000, true, true, 0, false))
        watch.answered(token)
        assertEquals(WatchdogAction.NONE, watch.sample(23000, true, true, 0, false))
        assertNotNull(watch.probe(23000))
    }

    @Test fun responsiveSlowReadNeedsContinuousForegroundTime() {
        val watch = UiWatchdog()
        watch.arm(0)
        watch.cancel(keepProbe = true)
        watch.arm(50_000)
        watch.answered(watch.probe(50_000)!!)
        assertEquals(WatchdogAction.NONE, watch.sample(64_999, true, true, 64_999, false))
        assertEquals(WatchdogAction.NONE, watch.sample(65_000, true, true, 14_999, false))
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(65_001, true, true, 15_000, false))
    }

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
        assertEquals(WatchdogAction.OFFER_RECOVERY, watch.sample(99000, true, false, 0, false))
        fun stalled(ready: Boolean, busy: Boolean) = UiWatchdog().run {
            arm(100)
            sample(15100, true, ready, if (ready) 20000 else 0, busy)
        }
        assertEquals(WatchdogAction.NONE, stalled(true, true))
        assertEquals(WatchdogAction.WAIT, stalled(false, true))
        assertEquals(WatchdogAction.OFFER_RECOVERY, stalled(true, false))
        assertEquals(WatchdogAction.OFFER_RECOVERY, stalled(false, false))
    }
}
