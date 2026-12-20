package com.ggumtak.myamgi.update

import com.ggumtak.myamgi.host.UiBundle
import com.ggumtak.myamgi.host.DirAssetSource
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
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

    private fun bundle(name: String, version: String, index: String = "index", labelled: Boolean = true): File {
        val dir = temp.newFolder(name)
        val files = mapOf("index.html" to index, "card-frame.html" to "frame",
            UiBundle.VERSION_FILE to buildJsonObject {
                put("version", version)
                put("minBuild", 75)
                put("profileProtocol", 2)
                if (labelled) put("flavor", "pro")
            }.toString())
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

    @Test fun unlabelledProIsOnlyAllowedForVerifiedLegacyInstallations() {
        val dir = bundle("ui-ota", id.version, labelled = false)
        val bytes = File(dir, UiBundle.VERSION_FILE).readBytes()
        assertNull(OtaUiUpdater.parseNewerVersion(bytes, "2.0.90"))
        assertEquals(id.version, restart().active?.version)
        File(dir, "index.html").writeText("damaged")
        assertNull(restart().active)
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

    private fun restart() = UiUpdateCoordinator(temp.root).also { it.reconcile("2.0.90", 95) }

    @Test fun timeoutPublishesBuiltinEvenWhenDiskWorkerReturnsLater() = runBlocking {
        bundle("ui-ota", id.version)
        val updates = UiUpdateCoordinator(temp.root)
        val release = CountDownLatch(1)
        updates.start(this, 95, 100) {
            release.await(5, TimeUnit.SECONDS)
            "2.0.90"
        }
        try {
            withTimeout(2000) { updates.uiReconciled.await() }
            assertNull(updates.selection())
            assertNull(updates.tryExclusive { true })
        } finally {
            release.countDown()
        }
        withTimeout(5000) { while (updates.inProgress) kotlinx.coroutines.delay(10) }
        assertNull(updates.active)
        assertEquals(id.version, updates.pending?.version)
        assertNull(updates.open("card-frame.html"))
        updates.beginDocument()
        updates.open("index.html")!!.close()
        assertEquals(id.version, updates.active?.version)
        assertNull(updates.pending)
    }

    @Test fun obsoleteLegacyInstallationsAreReclaimedOnlyWhenKnownOlder() {
        val live = bundle("ui-ota", "2.0.88", labelled = false)
        val backup = bundle("ui-ota-old", "2.0.90")
        assertNull(restart().active)
        assertFalse(live.exists())
        assertFalse(backup.exists())
    }

    @Test fun startupExceptionDoesNotEscapeOrStrandFirstPage() = runBlocking {
        val updates = UiUpdateCoordinator(temp.root)
        updates.start(this, 95) { error("asset unavailable") }
        withTimeout(2000) { updates.uiReconciled.await() }
        assertNull(updates.active)
    }

    @Test fun firstLaunchValidatesThirtyMiB() {
        val dir = bundle("ui-ota", id.version)
        val checks = File(dir, UiBundle.CHECKS)
        val entries = kotlinx.serialization.json.Json.parseToJsonElement(checks.readText()) as kotlinx.serialization.json.JsonObject
        val data = ByteArray(52_700) { it.toByte() }
        val hash = java.math.BigInteger(1, MessageDigest.getInstance("SHA-256").digest(data)).toString(16).padStart(64, '0')
        checks.writeText(buildJsonObject {
            entries.forEach { (name, value) -> put(name, value) }
            repeat(596) {
                val path = "asset-$it"
                File(dir, path).writeBytes(data)
                put(path, hash)
            }
        }.toString())
        val start = System.nanoTime()
        assertEquals(id.version, restart().active?.version)
        println("OTA migration (600 files): ${(System.nanoTime() - start) / 1_000_000} ms")
    }

    @Test fun interruptedSwapUsesOnlyCompleteAllowedBundle() {
        val live = bundle("ui-ota", "2.0.98")
        val old = File(temp.root, "ui-ota-old")
        val part = temp.newFile("ui-ota.zip.part")
        // Before first rename, after first rename, after second rename.
        val uncommitted = bundle("ui-ota-staging", "2.0.101")
        assertEquals("2.0.98", restart().active?.version)
        assertFalse(part.exists() || uncommitted.exists())
        assertTrue(live.renameTo(old))
        bundle("ui-ota-staging", "2.0.101")
        assertEquals("2.0.98", restart().active?.version)
        assertTrue(live.renameTo(old))
        assertTrue(bundle("ui-ota-staging", "2.0.101").renameTo(live))
        assertEquals("2.0.101", restart().active?.version)
        assertFalse(old.exists())
        File(live, "card-frame.html").writeText("bad")
        bundle("ui-ota-old", "2.0.99")
        assertEquals("2.0.99", restart().active?.version)
        FailedUiStore(temp.root).quarantine(id, 1)
        bundle("ui-ota-old", "2.0.98")
        assertNull(restart().active)
        File(temp.root, "ota.failed.v1").writeText("broken")
        assertNull(restart().active)
    }

    @Test fun coldStartRejectsUnverifiedChangesToAnInstalledTree() {
        val live = bundle("ui-ota", id.version)
        val first = restart().active!!
        assertEquals(first, restart().active)
        File(live, "index.html").writeText("broken")
        assertNull(restart().active)
        assertTrue(live.deleteRecursively())
        bundle("ui-ota", id.version, "changed")
        assertNull(restart().active)
    }

    @Test fun installedUpdateKeepsServingTheOpenDocumentUntilReload() {
        val live = bundle("ui-ota", "2.0.98", "old")
        val updates = restart()
        val stage = bundle("ui-ota-staging", id.version, "new")
        updates.tryExclusive { updates.installLocked(stage) { id.copy(sha256 = it) } }
        assertEquals("2.0.98", updates.selection()?.version)
        assertTrue(File(live.parentFile, "ui-ota-old/card-frame.html").isFile)
        fun read(path: String) = updates.open(path)!!.bufferedReader().use { it.readText() }
        assertTrue(read(UiBundle.VERSION_FILE).contains("2.0.98"))
        // A preload/fetch must not commit a document navigation.
        assertEquals("old", read("index.html"))
        updates.beginDocument()
        assertEquals("new", read("index.html"))
        assertTrue(read(UiBundle.VERSION_FILE).contains(id.version))
    }

    @Test fun recoveryOfPinnedDocumentNeverRemovesThePendingNewerInstall() {
        bundle("ui-ota", "2.0.98")
        val updates = restart()
        val displayed = updates.active!!
        val stage = bundle("ui-ota-staging", id.version)
        updates.tryExclusive { updates.installLocked(stage) { id.copy(sha256 = it) } }
        assertTrue(updates.recover(displayed, updates.pending))
        assertNull(updates.active)
        assertNull(updates.pending)
        assertEquals(displayed, FailedUiStore(temp.root).failed()?.bundle)
        assertEquals(id.version, restart().active?.version)
    }

    @Test fun staleRecoveryCannotDeleteNewerUi() {
        val live = bundle("ui-ota", "2.0.98", "first")
        val builtin = bundle("builtin", "2.0.90", "builtin")
        val updates = restart()
        val ui = UiBundle(DirAssetSource(builtin), live, managedOta = updates)
        fun index() = ui.open("index.html")!!.bufferedReader().use { it.readText() }
        assertEquals("first", index())
        val stale = updates.active!!
        val stage = bundle("ui-ota-staging", id.version, "other")
        stage.listFiles()!!.forEach { it.setLastModified(File(live, it.name).lastModified()) }
        updates.tryExclusive { updates.installLocked(stage) { id.copy(sha256 = it) } }
        assertFalse(updates.recover(stale))
        updates.beginDocument()
        assertEquals("other", index())
        assertFalse(updates.recover(stale))
        val current = updates.active!!
        assertFalse(updates.recover(current) {
            assertTrue(updates.switching)
            false
        })
        assertFalse(updates.switching)
        val obstacle = temp.newFolder("ota.failed.v1.tmp")
        assertFalse(updates.recover(current))
        assertEquals("other", index())
        assertTrue(obstacle.delete())
        assertTrue(updates.recover(current))
        assertFalse(updates.switching)
        assertEquals("builtin", index())
        assertFalse(updates.recover(current))
        bundle("ui-ota", "2.0.100.0", "changed bytes")
        assertNull(restart().active)
        bundle("ui-ota-old", "2.0.101")
        assertEquals("2.0.101", restart().active?.version)
    }

    @Test fun startupHasPriorityAndRunsOnceEvenUnderContention() {
        val other = restart()
        val calls = java.util.concurrent.atomic.AtomicInteger()
        val coordinator = UiUpdateCoordinator(temp.root) { calls.incrementAndGet() }
        bundle("ui-ota", id.version)
        val part = temp.newFile("ui-ota.zip.part")
        assertNull(coordinator.tryExclusive { error("must refuse before startup") })
        val entered = CountDownLatch(1)
        lateinit var worker: Thread
        other.tryExclusive {
            worker = thread {
                entered.countDown()
                coordinator.reconcile("2.0.90", 95)
            }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertNull(coordinator.tryExclusive { true })
        }
        worker.join(5000)
        assertFalse(worker.isAlive)
        coordinator.reconcile("9", 95)
        assertEquals(1, calls.get())
        assertEquals(id.version, coordinator.active?.version)
        assertFalse(part.exists())
        assertTrue(coordinator.tryExclusive { true } == true)
    }

    @Test fun overlapReturnsBusy() {
        val coordinator = restart()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val first = thread {
            coordinator.tryExclusive { entered.countDown(); release.await(5, TimeUnit.SECONDS) }
        }
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertNull(coordinator.tryExclusive { true })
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
