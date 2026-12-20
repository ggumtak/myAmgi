package com.ggumtak.myamgi.update

import com.ggumtak.myamgi.host.UiBundle
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class UiUpdateCoordinatorTest {
    @get:Rule val temp = TemporaryFolder()
    private val id = UiIdentity("2.0.100", "a".repeat(64), "pro", 75)

    private fun bundle(name: String, version: String, index: String = "index"): File {
        val dir = temp.newFolder(name)
        val files = mapOf("index.html" to index, "card-frame.html" to "frame",
            UiBundle.VERSION_FILE to """{"version":"$version","minBuild":75,"profileProtocol":2,"flavor":"pro"}""")
        val checks = buildJsonObject {
            files.forEach { (path, content) ->
                File(dir, path).writeText(content)
                val digest = MessageDigest.getInstance("SHA-256").digest(content.toByteArray())
                put(path, java.math.BigInteger(1, digest).toString(16).padStart(64, '0'))
            }
        }
        File(dir, UiBundle.CHECKS).writeText(checks.toString())
        return dir
    }

    @Test fun identityIsIndependentOfDirectoryButBindsContents() {
        val first = UiBundle.validatedDigest(bundle("one", id.version))
        assertNotNull(first)
        assertEquals(first, UiBundle.validatedDigest(bundle("two", id.version)))
        val changed = bundle("changed", id.version, "other")
        assertNotEquals(first, UiBundle.validatedDigest(changed))
        File(changed, "card-frame.html").writeText("broken")
        assertNull(UiBundle.validatedDigest(changed))
    }

    @Test fun overlapReturnsBusy() {
        val coordinator = UiUpdateCoordinator(temp.root)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val first = thread {
            coordinator.tryExclusive { entered.countDown(); release.await(5, TimeUnit.SECONDS) }
        }
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertNull(UiUpdateCoordinator(temp.root).tryExclusive { true })
        } finally {
            release.countDown()
            first.join()
        }
        assertThrows(IllegalStateException::class.java) { coordinator.tryExclusive<Unit> { error("failure") } }
        assertTrue(coordinator.tryExclusive { coordinator.tryExclusive { true } == null } == true)
    }

    @Test fun checksBothAnnouncementAndExtractedMetadataAgainstLiveState() {
        val expected = OtaUiUpdater.Available(id.version, 0, "", 75)
        val bytes = File(bundle("zip", id.version), UiBundle.VERSION_FILE).readBytes()
        val failed = FailedUi(1, id.copy(version = "2.0.100.0"), 1)
        assertNull(OtaUiUpdater.parseNewerVersion(bytes, "2.0.90", failed))
        fun validate(current: String = "2.0.99", floor: FailedUi? = null, build: Int = 75,
                     candidate: OtaUiUpdater.Available = expected, data: ByteArray = bytes) =
            OtaUiUpdater.validateInstall(data, current, floor, candidate, build, id.sha256)
        assertEquals(id, validate())
        assertThrows(IllegalStateException::class.java) { validate(floor = failed) }
        assertThrows(IllegalStateException::class.java) { validate(current = "2.0.101") }
        assertThrows(IllegalStateException::class.java) { validate(build = 74) }
        assertThrows(IllegalStateException::class.java) { validate(candidate = expected.copy(minBuild = 74)) }
        assertThrows(IllegalStateException::class.java) { validate(candidate = expected.copy(version = "2.0.100.0")) }
        assertThrows(IllegalStateException::class.java) { validate(data = String(bytes).replace("pro", "other").toByteArray()) }
    }

    @Test fun failedVersionSurvivesRestart() {
        val store = FailedUiStore(temp.root)
        store.recordInstalled(id)
        store.quarantine(id, 42)
        val restarted = FailedUiStore(temp.root)
        assertEquals(id, restarted.installed())
        val failed = restarted.failed()
        assertEquals(FailedUi(1, id, 42), failed)
        assertTrue(isBlocked("2.0.100.0", failed))
        assertTrue(isBlocked("2.0.99", failed))
        assertFalse(isBlocked("2.0.101", failed))
        assertEquals(failed, restarted.quarantine(id.copy(sha256 = "b".repeat(64)), 43))
        assertEquals(failed, restarted.quarantine(id.copy(version = "2.0.98"), 44))
        assertTrue(File(temp.root, "ota.failed.v1.tmp").mkdir())
        assertThrows(Exception::class.java) { restarted.quarantine(id.copy(version = "2.0.101"), 45) }
        assertEquals(failed, restarted.failed())
        File(temp.root, "ota.failed.v1").writeText("{}")
        assertThrows(Exception::class.java) { restarted.failed() }
    }
}
