package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.file.FileSystemException

class TransferRecoveryTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun collection(name: String): File {
        val dir = tmp.newFolder(name)
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        AnkiEngine.setCollectionDir(dir)
        try {
            AnkiEngine.createDeck(name)
            File(AnkiEngine.getMediaDir(), "sample.txt").writeText(name.repeat(256 * 1024))
        } finally {
            AnkiEngine.closeAll()
        }
        return dir
    }

    @Test fun blockedRecoveryKeepsTheCollectionClosedUntilItSucceeds() {
        val live = collection("blocked")
        val journal = File(tmp.root, ".transfer-pending").apply { mkdir() }
        val unknown = File(journal, "unknown").apply { writeText("x") }
        assertFalse(attachCollection(tmp.root, live))
        assertThrows(IllegalStateException::class.java) { AnkiEngine.ensureOpen() }
        assertTrue(unknown.isFile)
        assertTrue(unknown.delete())
        assertTrue(attachCollection(tmp.root, live))
        try {
            assertTrue(AnkiEngine.getDeckNames().any { it.name == "blocked" })
        } finally {
            AnkiEngine.closeAll()
        }
    }

    @Test fun interruptedJlptReplacementRestoresOriginal() {
        val live = collection("old")
        val next = collection("new")
        val prefs = tmp.newFile("prefs.json")
        val before = jlptFixture().toString()
        prefs.writeText(before)
        assertThrows(FileSystemException::class.java) {
            TransferSwap(tmp.root, live).install(next, File(tmp.root, "retired")) {
                prefs.writeText(jsonOf("jlpt.words" to 1).toString())
                throw FileSystemException("interrupted")
            }
        }
        recoverOfflineTransfer(tmp.root, live)
        assertEquals(before, prefs.readText())
        assertEquals(jlptFixture(), Prefs(prefs).all())
        assertEquals("old".repeat(256 * 1024), File(live, "collection.media/sample.txt").readText())
    }

    @Test fun lowSpaceLeavesTheOriginalForItsOwnRecoveryOnly() {
        val data = tmp.root
        val live = collection("original")
        val stage = collection("incoming")
        val retired = File(data, "retired")
        val prefs = tmp.newFile("prefs.json")
        val original = jsonOf("theme" to "dark").toString()
        prefs.writeText(original)
        val swap = TransferSwap(data, live)
        assertThrows(FileSystemException::class.java) {
            swap.install(stage, retired) {
                prefs.writeText(jsonOf("theme" to "eink").toString())
                throw FileSystemException("simulated low storage")
            }
        }

        val journal = File(data, ".transfer-pending")
        val other = TransferSwap(data, live)
        assertThrows(HostError::class.java) { other.install(stage, retired) {} }
        assertThrows(HostError::class.java) { other.rollback() }
        assertTrue(File(journal, "previous/collection.anki2").isFile)
        assertEquals(original, File(journal, "prefs.json").readText())

        val extra = File(journal, "keep.txt").apply { writeText("keep") }
        assertThrows(IllegalStateException::class.java) { swap.rollback() }
        assertEquals("keep", extra.readText())
        assertTrue(File(journal, "previous/collection.anki2").isFile)
        assertTrue(extra.renameTo(File(data, "keep.txt")))

        recoverOfflineTransfer(data, live)
        assertEquals(original, prefs.readText())
        assertEquals("original".repeat(256 * 1024), File(live, "collection.media/sample.txt").readText())
        assertFalse(journal.exists())
        assertFalse(retired.exists())
    }
}
