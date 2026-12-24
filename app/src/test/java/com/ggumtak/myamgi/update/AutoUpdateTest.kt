package com.ggumtak.myamgi.update

import android.content.pm.PackageInstaller
import com.ggumtak.myamgi.update.AutoUpdate.Record
import com.ggumtak.myamgi.update.AutoUpdate.Step
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class AutoUpdateTest {
    private fun step(latest: Int = 100, record: Record = Record(), downloaded: Boolean = true, sdk: Int = 31) =
        AutoUpdate.step(latest, 99, record, downloaded, sdk)

    @Test fun installsOnlyANewerDownloadedVersion() {
        assertEquals(Step.INSTALL, step())
        assertEquals(Step.DOWNLOAD, step(downloaded = false))
        assertEquals(Step.NOTHING, step(latest = 99))
        assertEquals("never back", Step.NOTHING, step(latest = 98, downloaded = false))
    }

    @Test fun olderAndroidDownloadsAheadAndLeavesTheTap() {
        for (sdk in 26..30) {
            assertEquals(Step.DOWNLOAD, step(downloaded = false, sdk = sdk))
            assertEquals(Step.NOTHING, step(sdk = sdk))
        }
        for (sdk in 31..36) assertEquals(Step.INSTALL, step(sdk = sdk))
    }

    @Test fun aVersionThatDidNotWorkIsLeftToTheBanner() {
        var record = Record()
        repeat(AutoUpdate.TRIES) {
            assertNotEquals(Step.NOTHING, step(record = record, downloaded = false))
            record = AutoUpdate.tried(record, 100)
        }
        assertEquals(Step.NOTHING, step(record = record))
        assertEquals(Step.NOTHING, step(record = record, downloaded = false))
        assertEquals(Step.NOTHING, step(record = Record(100, 1, refused = true)))
        // The next version starts over.
        assertEquals(Step.INSTALL, step(latest = 101, record = Record(100, 3, refused = true)))
        assertEquals(Record(101, 1), AutoUpdate.tried(Record(100, 3, refused = true), 101))
    }

    @Test fun keepsTheDownloadWhenAndroidWantsATap() {
        assertFalse(AutoUpdate.spent(PackageInstaller.STATUS_PENDING_USER_ACTION))
        assertFalse(AutoUpdate.spent(PackageInstaller.STATUS_FAILURE_ABORTED))
        assertTrue(AutoUpdate.spent(PackageInstaller.STATUS_SUCCESS))
        assertTrue(AutoUpdate.spent(PackageInstaller.STATUS_FAILURE_INVALID))
    }

    // The local JVM has no installer and no window. Check the wiring in the source.
    private fun source(path: String) = File("src/main/java/com/ggumtak/myamgi/$path").readText().replace("\r\n", "\n")

    @Test fun automaticAnswersNeverOpenAScreen() {
        val receiver = source("update/UpdateReceiver.kt")
        val auto = receiver.substringAfter("EXTRA_AUTO").substringBefore("when (status)")
        assertTrue(auto.contains("return"))
        assertFalse(auto.contains("startActivity") || auto.contains("Toast"))
        val update = source("update/AutoUpdate.kt")
        assertFalse(update.contains("startActivity") || update.contains("installWithContext"))
    }

    @Test fun commitsOnlyWhileNothingCanBegin() {
        val install = source("update/AutoUpdate.kt").substringAfter("private fun install(").substringBefore("\n    }")
        var at = -1
        for (next in listOf("AppUpdater.stage(", "tryExclusive", "api.ifIdle", "unused(app)", "AppUpdater.send(", "done.await(")) {
            at = install.indexOf(next, at + 1)
            assertTrue(next, at >= 0)
        }
    }

    @Test fun anOpenAppOrAFileOnItsWayIsInUse() {
        val ask = source("ui/MainActivity.kt").substringAfter("fun askUnused(").substringBefore("\n    }")
        for (use in listOf("foreground", "pendingFileCallback", "pendingDownloadUrl", "pendingFocusAccess", "pendingOpenFileEvent", "copying"))
            assertTrue(use, use in ask.substringBefore("return answer(false)"))
    }
}
