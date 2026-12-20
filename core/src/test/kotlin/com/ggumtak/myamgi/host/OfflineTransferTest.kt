package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import anki.scheduler.CardAnswer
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

    private fun start(device: String) {
        AnkiEngine.closeAll()
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        val root = File(data, device).apply { mkdirs() }
        val platform = object : Platform {
            override fun info() = PlatformInfo("android", "test", 0, "pro", device)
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

    @Test fun legacyGamePrefsSurviveTransferRestartAndOrdinarySettingsChanges() {
        start("pro")
        val game = jsonOf(
            "friends.day" to "2026-12-15", "friends.opened" to 3,
            "friends.album" to mapOf("곰" to listOf("2026-12-16")),
            "friends.home" to mapOf("friend" to "곰", "crowned" to false),
            "friends.hatched" to 1, "friends.draws" to mapOf("곰" to 1),
            "room.start" to "2026-12-15", "room.day" to "2026-12-16",
            "room.wallet" to mapOf("coins" to 0, "earned" to 0, "work" to 123, "at" to 456),
            "study.soundEffects" to true, "study.haptics" to true
        )
        conflict { host.call("prefs.set", game) }
        host.prefs.set(game) // Existing file from the previous shell.
        val file = export()

        start("second")
        apply(preview(file).requireStr("id"))
        start("second")
        val guard = host.prefs.all().getValue(ProfileLedger.HISTORY)
        assertEquals("456", guard.jsonObject.str("base"))
        val restored = JsonObject(game + (ProfileLedger.HISTORY to guard))
        assertEquals(restored, host.call("prefs.get", jsonOf()))
        val study = jsonOf("theme" to "eink", "goal.targetCards" to 30)
        conflict { host.call("prefs.set", jsonOf("friends.home" to null, "room.day" to "2026-12-17")) }
        assertEquals(JsonObject(restored + study), host.call("prefs.set", study))
        assertEquals(JsonObject(restored + study), host.prefs.all())
    }

    @Test fun protectedSnapshotSurvivesRoundTripAndCannotBeReplacedByAStaleUi() {
        start("pro")
        val saved = sampleProfile()
        host.prefs.set(saved)
        val snap = host.call("profile.snapshot", jsonOf()).jsonObject
        conflict { host.call("prefs.set", jsonOf("room.goal" to null, "room.wallet" to jsonOf())) }
        val file = export()
        start("second")
        apply(preview(file).requireStr("id"))
        assertEquals(saved, host.prefs.all())
        assertEquals(saved, host.call("prefs.get", jsonOf()))
        val back = export()
        start("pro")
        apply(preview(back).requireStr("id"))
        assertEquals(saved, host.prefs.all())
        conflict { host.call("profile.commit", jsonOf("epoch" to snap["epoch"], "rev" to "1", "generation" to null)) }
        assertEquals(saved, host.prefs.all())
    }

    @Test fun nativeActivityUsesActualAnswersAndAnExactRollingWindow() {
        start("pro")
        val id = AnkiEngine.createDeck("검사용")
        AnkiEngine.addNote(AnkiEngine.getNotetypeNames().first().id, id, listOf("앞", "뒤"), emptyList())
        AnkiEngine.setCurrentDeck(id)
        val card = AnkiEngine.getQueuedCards(1).getCards(0)
        AnkiEngine.answerCard(card.card.id, card.states, CardAnswer.Rating.GOOD, 500)
        val summary = activitySummary(System.currentTimeMillis())
        assertEquals(1L, summary.count)
        assertEquals(1L, summary.recent)
        assertEquals(0L, activitySummary(summary.latest + 86400000L).recent)
        assertTrue(AnkiEngine.undo())
        assertEquals(0L, activitySummary(System.currentTimeMillis()).count)
        assertTrue(AnkiEngine.redo())
        assertEquals(1L, activitySummary(System.currentTimeMillis()).count)
    }

    @Test fun invalidJournalWithValidChecksumCannotReachReplacement() {
        start("sender")
        host.prefs.set(jlptFixture())
        val archive = export()
        val bytes = archive.readBytes()
        val headerSize = java.nio.ByteBuffer.wrap(bytes).getInt(8)
        val header = String(bytes, 12, headerSize, Charsets.UTF_8)
        val forged = header.replace("20240229", "20240230")
        assertNotEquals(header, forged)
        forged.toByteArray().copyInto(bytes, 12)
        java.security.MessageDigest.getInstance("SHA-256").digest(bytes.copyOf(bytes.size - 32))
            .copyInto(bytes, bytes.size - 32)
        archive.writeBytes(bytes)
        start("receiver")
        val deck = AnkiEngine.createDeck("before")
        val before = host.prefs.set(jlptFixture())
        val error = assertThrows(HostError::class.java) { preview(archive) }
        assertEquals("transfer_jlpt_invalid", error.detail)
        assertTrue(host.backups.transferBackups().isEmpty())
        assertTrue(AnkiEngine.getDeckNames().any { it.id == deck })
        assertEquals(before, host.prefs.all())
        assertFalse(File(host.dataDir, ".transfer-pending").exists())
    }

    @Test fun jlptJournalsAreReplacedAndSafetyBackedUpEvenForLegacyImports() {
        start("old")
        val legacy = export()
        start("new")
        host.prefs.set(jlptFixture())
        val current = export()
        start("receiver")
        val local = jsonOf("jlpt.timer.v1" to 12, "sync.token" to "device")
        host.prefs.set(local)
        apply(preview(current).requireStr("id"))
        assertEquals(JsonObject(local + jlptFixture()), host.prefs.all())
        val safety = apply(preview(legacy).requireStr("id")).requireStr("safetyBackup")
        assertEquals(local, host.prefs.all())
        apply(call("preview", "backup" to safety).requireStr("id"))
        assertEquals(JsonObject(local + jlptFixture()), host.prefs.all())
    }

    @Test fun replaceWithConsentAndRecoverTheOtherCollection() {
        start("second")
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
        assertEquals("pro", candidate.str("flavor"))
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
        val imported = TransferPreferences.portable(host.prefs.all())
        assertEquals(TransferPreferences.portable(settings), JsonObject(imported - ProfileLedger.HISTORY))
        val boundary = imported.getValue(ProfileLedger.HISTORY).jsonObject
        assertEquals("0", boundary.str("base"))
        assertEquals("0", boundary.str("credit"))
        assertTrue(ProfileLedger.validHistory(boundary))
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
        start("second")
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
        start("second")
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
