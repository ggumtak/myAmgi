package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import com.ggumtak.myamgi.host.TransferSpace.Companion.MIB
import com.ggumtak.myamgi.host.TransferSpace.Companion.RESERVE
import kotlinx.serialization.json.jsonObject
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** Real engine exports only. Simulate storage limits without filling the host filesystem. */
class TransferSpaceTest {
    @get:Rule val tmp = TemporaryFolder()
    private lateinit var host: HostApi
    private lateinit var source: File
    private var deck = 0L
    private val work get() = File(tmp.root, ".transfer-work")
    private val media get() = File(AnkiEngine.getMediaDir(), "sample.pcm")

    @Before fun start() {
        AnkiEngine.closeAll()
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        val platform = object : Platform {
            override fun info() = PlatformInfo("android", "test", 0, "pro", "test")
        }
        val assets = DirAssetSource(tmp.root)
        host = HostServer(assets, null, assets, tmp.root, platform, collectionDir = tmp.newFolder("collection")).api
        AnkiEngine.ensureOpen()
        media.outputStream().use { out ->
            val silence = ByteArray(64 * 1024)
            repeat(128) { out.write(silence) }
        }
        source = File(tmp.root, "sample.myamgi")
        OfflineTransfer(host).export(source)
        assertTrue(source.length() < MIB)
        deck = AnkiEngine.createDeck("현재 기기")
        host.prefs.set(jsonOf("theme" to "dark"))
    }

    @After fun close() = AnkiEngine.closeAll()

    private fun preview(transfer: OfflineTransfer): String {
        host.uploadDir.mkdirs()
        val uploaded = source.copyTo(File(host.uploadDir, "upload-${UUID.randomUUID()}.myamgi"))
        return transfer.preview(jsonOf("path" to uploaded.path)).requireStr("id")
    }

    private fun preserved() {
        assertFalse(work.exists())
        assertFalse(File(tmp.root, ".transfer-pending").exists())
        assertTrue(host.uploadDir.listFiles().isNullOrEmpty())
        assertTrue(host.backups.transfers.listFiles().isNullOrEmpty())
        assertTrue(tmp.root.listFiles()!!.none { it.name.endsWith(".part") })
        assertTrue(AnkiEngine.getDeckNames().any { it.id == deck })
        assertEquals("dark", host.prefs.all().str("theme"))
        assertEquals(8 * MIB, media.length())
    }

    @Test fun normalPackageChecksEachLimitAndActualBytes() {
        for ((space, detail) in listOf(
            TransferSpace(archiveLimit = source.length() - 1) to "transfer-file-limit",
            TransferSpace(mediaLimit = 0) to "transfer-media-limit",
            TransferSpace(stageLimit = MIB) to "transfer-stage-limit"
        )) {
            assertEquals(detail, assertThrows(HostError::class.java) { preview(OfflineTransfer(host, space)) }.detail)
            preserved()
        }
        val footprint = TransferSpace().measure(AnkiEngine.getCollectionDir())
        assertTrue(footprint.bytes > 8 * MIB)
        assertEquals("transfer-stage-limit", assertThrows(HostError::class.java) {
            TransferSpace(stageLimit = 8 * MIB).measure(AnkiEngine.getCollectionDir())
        }.detail)
    }

    @Test fun lowSpaceBeforeExpansionAndAfterStaging() {
        var staged = false
        val before = TransferSpace {
            staged = staged || File(work, "incoming").exists()
            RESERVE + MIB
        }
        assertEquals(507, assertThrows(HostError::class.java) { preview(OfflineTransfer(host, before)) }.status)
        assertFalse(staged)
        preserved()
        val after = TransferSpace {
            if (File(work, "incoming/collection.anki2").exists()) RESERVE - 1 else Long.MAX_VALUE
        }
        assertEquals(507, assertThrows(HostError::class.java) { preview(OfflineTransfer(host, after)) }.status)
        preserved()
    }

    @Test fun replacementDocumentCannotReadOutgoingCachedPreferences() {
        host.uploadDir.mkdirs()
        val file = source.copyTo(File(host.uploadDir, "upload-${UUID.randomUUID()}.myamgi"))
        val id = host.call("transfer.preview", jsonOf("path" to file.path)).jsonObject.requireStr("id")
        val apply = AnkiEngine.monitor.measured("runDbCommand.read") {
            val job = CompletableFuture.supplyAsync {
                host.call("transfer.apply", jsonOf("id" to id, "replace" to true))
            }
            val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (AnkiEngine.health().queued == 0 && System.nanoTime() < end) Thread.yield()
            assertEquals(1, AnkiEngine.health().queued)
            assertTrue(host.collectionExclusive && host.applyingTransfer)
            assertEquals("busy", assertThrows(HostError::class.java) { host.call("prefs.get", jsonOf()) }.detail)
            job
        }
        apply.get(10, TimeUnit.SECONDS)
        assertFalse(host.collectionExclusive || host.applyingTransfer)
        assertNull(host.call("prefs.get", jsonOf()).jsonObject.str("theme"))
        host.call("profile.snapshot", jsonOf())
    }

    @Test fun changingTheDestinationInvalidatesTheSnapshotEvenIfRevertedLater() {
        val transfer = OfflineTransfer(host)
        val approval = jsonOf("id" to preview(transfer), "replace" to true)
        host.prefs.set(jsonOf("theme" to "eink"))
        assertEquals("transfer-changed", assertThrows(HostError::class.java) { transfer.apply(approval) }.detail)
        assertEquals("eink", host.prefs.all().str("theme"))
        host.prefs.set(jsonOf("theme" to "dark"))
        assertEquals("confirmation-required", assertThrows(HostError::class.java) { transfer.apply(approval) }.detail)
        preserved()
    }

    @Test fun lowSpaceDuringExportAndSafetyCopyConsumesConfirmationOnlyOnce() {
        var low = true
        val transfer = OfflineTransfer(host, TransferSpace {
            // Let the native export and wrapped write complete, then fail the last space check.
            if (low && it.listFiles().orEmpty().any { file -> file.name.endsWith(".part") }) 0 else Long.MAX_VALUE
        })
        val destination = File(tmp.root, "export.myamgi")
        assertEquals(507, assertThrows(HostError::class.java) { transfer.export(destination) }.status)
        assertFalse(destination.exists())
        preserved()
        val approval = jsonOf("id" to preview(transfer), "replace" to true)
        assertEquals(507, assertThrows(HostError::class.java) { transfer.apply(approval) }.status)
        preserved()
        low = false
        assertEquals(409, assertThrows(HostError::class.java) { transfer.apply(approval) }.status)
        preserved()
        val retry = jsonOf("id" to preview(transfer), "replace" to true)
        transfer.apply(retry)
        assertEquals(409, assertThrows(HostError::class.java) { transfer.apply(retry) }.status)
        assertEquals(1, host.backups.transferBackups().size)
        assertFalse(AnkiEngine.getDeckNames().any { it.id == deck })
    }
}
