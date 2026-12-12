package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.UUID

class OfflineTransferTest {
    @get:Rule val tmp = TemporaryFolder()
    private val data get() = tmp.root
    private lateinit var host: HostApi
    private val media get() = File(AnkiEngine.getMediaDir(), "미디어.svg")

    private fun start(flavor: String) {
        AnkiEngine.closeAll()
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        val root = File(data, flavor).apply { mkdirs() }
        val platform = object : Platform {
            override fun info() = PlatformInfo("android", "test", 0, flavor, flavor == "comet", "test")
        }
        val assets = DirAssetSource(root)
        host = HostServer(assets, null, assets, root, platform, collectionDir = File(root, "collection")).api
        AnkiEngine.ensureOpen()
    }

    @After fun close() = AnkiEngine.closeAll()

    private fun call(name: String, vararg args: Pair<String, Any?>): JsonObject =
        host.call("transfer.$name", jsonOf(*args)).jsonObject

    private fun export() = File(call("export").requireStr("path"))
    private fun preview(file: File): JsonObject {
        host.uploadDir.mkdirs()
        val upload = file.copyTo(File(host.uploadDir, "upload-${UUID.randomUUID()}.myamgi"))
        return call("preview", "path" to upload.path).also { assertFalse(upload.exists()) }
    }

    private fun apply(id: String) = call("apply", "id" to id, "replace" to true)
    private fun conflict(block: () -> Unit) {
        assertEquals(409, assertThrows(HostError::class.java, block).status)
    }

    @Test fun bothFlavorsReplaceWithConsentAndRecoverTheOtherCollection() {
        start("comet")
        val id = AnkiEngine.createDeck("합성 한자")
        AnkiEngine.addNote(AnkiEngine.getNotetypeNames().first().id, id, listOf("涼", "서늘할 량"), listOf("study"))
        media.writeText("source")
        val settings = jsonOf(
            "study.strokeSpeed.$id" to 3, "friends.album" to mapOf("곰" to listOf("2026-01-02")),
            "theme" to "eink", "sync.auto" to true, "test.token" to "source-private"
        )
        host.prefs.set(settings)
        val file = export()
        assertFalse(file.readBytes().toString(Charsets.ISO_8859_1).contains("source-private"))

        start("pro")
        val existing = jsonOf("theme" to "dark", "study.strokeSpeed.42" to 2, "test.token" to "local")
        host.prefs.set(existing)
        val other = AnkiEngine.createDeck("기존")
        media.writeText("target")
        val otherMedia = File(media.parentFile, "other.mp3").apply { writeText("old") }
        val candidate = preview(file)
        assertEquals("comet", candidate.str("flavor"))
        assertEquals(1L, candidate.long("media"))
        assertTrue(candidate.bool("hasAlbum", false))
        val token = candidate.requireStr("id")
        conflict { call("apply", "id" to token) }
        conflict { call("apply", "id" to token, "replace" to "true") }
        conflict { apply("wrong") }
        assertTrue(host.backups.transferBackups().isEmpty())
        assertEquals("target", media.readText())
        assertEquals(existing, host.prefs.all())
        val safety = apply(token).requireStr("safetyBackup")
        conflict { apply(token) }
        assertFalse(otherMedia.exists())
        assertEquals("source", media.readText())
        assertEquals(1, AnkiEngine.searchNotes("tag:study").size)
        assertEquals(TransferPreferences.portable(settings), TransferPreferences.portable(host.prefs.all()))
        assertEquals("local", host.prefs.all().str("test.token"))
        assertNull(host.prefs.all()["sync.auto"])

        start("pro")
        assertEquals(3, host.prefs.int("study.strokeSpeed.$id", 0))
        apply(preview(file).requireStr("id"))
        assertEquals(1, AnkiEngine.searchNotes("tag:study").size)
        assertEquals(2, host.backups.transferBackups().size)
        assertTrue(host.backups.list().isEmpty())
        host.backups.prune(1)
        apply(call("preview", "backup" to safety).requireStr("id"))
        assertEquals("target", media.readText())
        assertEquals("old", otherMedia.readText())
        assertEquals(existing, host.prefs.all())
        assertTrue(AnkiEngine.getDeckNames().any { it.id == other })
    }

    @Test fun badOrStaleInputsAndFailedSafetyBackupNeverReplaceTheDestination() {
        start("pro")
        val file = export()
        start("comet")
        media.writeText("keep")
        val id = AnkiEngine.createDeck("유지")
        val cancel = preview(file).requireStr("id")
        call("cancel", "id" to cancel)
        conflict { apply(cancel) }
        assertThrows(HostError::class.java) { call("preview", "backup" to "../prefs.json") }
        assertThrows(HostError::class.java) { call("preview", "path" to file.path) }
        assertThrows(HostError::class.java) { preview(tmp.newFile().apply { writeText("not a package") }) }
        val stale = preview(file).requireStr("id")
        AnkiEngine.createDeck("뒤늦은 편집")
        conflict { apply(stale) }
        val lost = preview(file).requireStr("id")
        assertTrue(File(host.dataDir, ".transfer-work/incoming/collection.anki2").delete())
        conflict { apply(lost) }
        val marker = File(AnkiEngine.getCollectionDir(), "unknown").apply { writeText("unrelated") }
        val unexpected = preview(file).requireStr("id")
        assertThrows(HostError::class.java) { apply(unexpected) }
        assertEquals("unrelated", marker.readText())
        assertTrue(marker.delete())
        val before = preview(file).requireStr("id")
        host.backups.dir.mkdirs()
        host.backups.transfers.writeText("cannot create a folder here")
        assertThrows(HostError::class.java) { apply(before) }
        assertTrue(AnkiEngine.getDeckNames().any { it.id == id })
        assertEquals("keep", media.readText())
        assertTrue(host.backups.transferBackups().isEmpty())
    }

    @Test fun aFailureAfterReopenRollsBackTheRealEngineAndItsCachedPreferences() {
        start("comet")
        host.prefs.set(jsonOf("theme" to "eink"))
        val file = export()
        start("pro")
        AnkiEngine.createDeck("유지")
        media.writeText("before")
        val original = jsonOf("theme" to "dark", "study.strokeSpeed.17" to 2)
        host.prefs.set(original)
        val token = preview(file).requireStr("id")
        // Force the last write (local sync cache invalidation) to fail after the prefs changed.
        File(host.dataDir, "host/sync.json").mkdirs()
        val error = assertThrows(HostError::class.java) { apply(token) }
        assertEquals("transfer-rollback", error.detail)
        assertEquals(1, host.backups.transferBackups().size)
        assertTrue(AnkiEngine.getDeckNames().any { it.name == "유지" })
        assertEquals("before", media.readText())
        assertEquals(original, host.prefs.all())
        start("pro")
        assertEquals(original, host.prefs.all())
        assertEquals("before", media.readText())
    }

    @Test fun restartRecoversBothDirectoriesAndPrefsUntilCommit() {
        val live = tmp.newFolder("live")
        val db = File(live, "collection.anki2").apply { writeText("prior") }
        val prefs = tmp.newFile("prefs.json").apply { writeText("{}") }
        val retired = File(data, "retired")
        fun incoming() = tmp.newFolder().apply { File(this, db.name).writeText("incoming") }
        // Interrupted between the two directory moves.
        assertThrows(Exception::class.java) {
            TransferSwap(data, live).install(File(data, "missing"), retired) { fail() }
        }
        assertFalse(live.exists())
        recoverOfflineTransfer(data, live)
        assertEquals("prior", db.readText())
        // Interrupted after writing the new prefs, before commit.
        assertThrows(IllegalStateException::class.java) {
            TransferSwap(data, live).install(incoming(), retired) {
                prefs.writeText("new")
                error("simulated process death")
            }
        }
        repeat(2) { recoverOfflineTransfer(data, live) }
        assertEquals("prior", db.readText())
        assertEquals("{}", prefs.readText())
        TransferSwap(data, live).install(incoming(), retired) { prefs.writeText("new") }
        recoverOfflineTransfer(data, live)
        assertEquals("incoming", db.readText())
        assertEquals("new", prefs.readText())
    }
}
