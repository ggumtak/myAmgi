package com.ggumtak.myamgi.engine

import anki.scheduler.BuryOrSuspendCardsRequest
import com.google.protobuf.ByteString
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** Yesterday's buried cards come back in one commit, however many there are. */
class DayStartTest {
    @get:Rule
    val tmp = TemporaryFolder()
    private val wal get() = File(AnkiEngine.getCollectionDir(), "collection.anki2-wal")

    @Before
    fun setUp() {
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        AnkiEngine.closeAll()
        AnkiEngine.setCollectionDir(tmp.newFolder("collection"))
    }

    @After
    fun tearDown() = AnkiEngine.closeAll()

    private fun buried() = AnkiEngine.searchCards("is:buried").size

    /** Buries [count] cards as if on an earlier learning day, then closes. */
    private fun buryYesterday(count: Int) {
        val basic = AnkiEngine.getNotetypeNames().map { it.id }
            .first { AnkiEngine.getNotetype(it).templatesCount == 1 }
        repeat(count) { AnkiEngine.addNote(basic, 1, listOf("front $it", "back"), emptyList()) }
        AnkiEngine.withBackend { b ->
            b.schedTimingToday()
            b.buryOrSuspendCards(AnkiEngine.searchCards(""), emptyList(), BuryOrSuspendCardsRequest.Mode.BURY_USER)
            // A new collection is on day 0, so "another day" is one the engine takes for a wrong clock.
            b.setConfigJson("lastUnburied", ByteString.copyFromUtf8("100"), false)
        }
        assertEquals(count, buried())
        AnkiEngine.closeCollection()
        wal.delete()
    }

    @Test
    fun opening_unburies_in_one_commit() {
        buryYesterday(400)
        AnkiEngine.ensureOpen()
        // One frame per changed page. Card by card this was over 400 commits and more than a megabyte.
        assertTrue("wal ${wal.length()}", wal.length() < 300_000)
        assertEquals(0, buried())
        AnkiEngine.closeCollection()
        assertEquals("not durable", 0, buried())
    }

    @Test
    fun cards_buried_today_stay_buried() {
        buryYesterday(3)
        AnkiEngine.withBackend { it.buryOrSuspendCards(AnkiEngine.searchCards("").take(1), emptyList(),
            BuryOrSuspendCardsRequest.Mode.BURY_USER) }
        AnkiEngine.closeCollection()
        AnkiEngine.rawCall("deckTree", ByteArray(0))
        AnkiEngine.rawCall("schedTimingToday", ByteArray(0))
        assertEquals(1, buried())
    }

    @Test
    fun a_failed_commit_never_leaves_later_writes_uncommitted() {
        for (rollbackFails in listOf(false, true)) {
            val deck = "after $rollbackFails"
            assertThrows(IllegalStateException::class.java) {
                AnkiEngine.withBackend { b ->
                    AnkiEngine.oneCommit(b, { kind ->
                        if (kind == "commit" || rollbackFails && kind == "rollback") error("disk full")
                        AnkiEngine.rawCall("runDbCommand", anki.generic.Json.newBuilder()
                            .setJson(ByteString.copyFromUtf8("""{"kind":"$kind"}""")).build().toByteArray())
                    }) { AnkiEngine.createDeck("lost $rollbackFails") }
                }
            }
            AnkiEngine.createDeck(deck)
            AnkiEngine.closeCollection()
            val names = AnkiEngine.getDeckNames().map { it.name }
            assertTrue(deck in names)
            assertTrue("lost $rollbackFails" !in names)
        }
    }
}
