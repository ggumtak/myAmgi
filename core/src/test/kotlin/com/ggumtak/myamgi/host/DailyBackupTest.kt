package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class DailyBackupTest {
    @get:Rule val tmp = TemporaryFolder()
    private lateinit var dir: File
    private lateinit var prefs: Prefs
    private var now = System.currentTimeMillis()
    private val service by lazy {
        BackupService(dir, prefs, HostLog(), writer = { it.writeText("by hand") }, clock = { now })
    }

    @Before
    fun setUp() {
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        AnkiEngine.closeAll()
        AnkiEngine.setCollectionDir(tmp.newFolder("collection"))
        dir = File(tmp.root, "backups")
        prefs = Prefs(File(tmp.root, "prefs.json"))
    }

    @After
    fun tearDown() = AnkiEngine.closeAll()

    private fun add(front: String) {
        val basic = AnkiEngine.getNotetypeNames().map { it.id }.first { AnkiEngine.getNotetype(it).templatesCount == 1 }
        AnkiEngine.addNote(basic, 1, listOf(front, "back"), emptyList())
    }

    private fun names() = service.list().map { it.name }

    /** A day that ends at [end], with a change made at [changed]. */
    private fun fake(end: Long, changed: Long) = service.daily(end, changed, {}) { File(it, "x.colpkg").writeText("auto") }

    @Test
    fun keepsTheCollectionOpenAndCanBeRestored() {
        add("before")
        AnkiEngine.setCurrentDeck(1)
        add("last")
        val undo = AnkiEngine.withBackend { it.getUndoStatus().undo }
        assertTrue(undo.isNotEmpty())
        val token = if (AnkiEngine.todayReviewsFirstV1) AnkiEngine.todayBegin().substringBefore(' ') else null
        val mod = AnkiEngine.changedAt()

        val made = service.daily()!!
        assertTrue(made.name, made.auto)
        assertEquals(listOf(made.name), names())
        assertFalse(File(dir, ".daily").exists())
        assertEquals("a backup must not look like a change to sync", mod, AnkiEngine.changedAt())
        if (token != null) AnkiEngine.todayQueue(token, anki.scheduler.GetQueuedCardsRequest.newBuilder().setFetchLimit(1).build().toByteArray())
        else assertEquals(undo, AnkiEngine.withBackend { it.getUndoStatus().undo })

        add("after")
        assertNull("one a day", service.daily())
        AnkiEngine.importColpkg(service.file(made.name).absolutePath)
        assertEquals(2, AnkiEngine.searchCards("").size)
    }

    @Test
    fun undoSurvives() {
        add("card")
        val before = AnkiEngine.withBackend { it.getUndoStatus() }
        assertNotNull(service.daily())
        assertEquals(before, AnkiEngine.withBackend { it.getUndoStatus() })
        AnkiEngine.withBackend { it.undo() }
        assertEquals(0, AnkiEngine.searchCards("").size)
    }

    @Test
    fun onePerDayAndNoneWithoutAChange() {
        val day = 86_400_000L
        val end = now + 1000
        assertNotNull(fake(end, now - 5000))
        assertNull(fake(end, now + 10))
        now += day
        assertNull("nothing changed since", fake(end + day, now - day - 5000))
        // Graded while the first one was being written, so it is not in there.
        assertNotNull(fake(end + day, now - day))
        assertEquals(2, names().size)
    }

    @Test
    fun automaticAndOtherBackupsNeverPushEachOtherOut() {
        prefs.set(jsonOf("backup.keep" to 2))
        val hand = service.create("manual").name
        repeat(BackupService.AUTO_KEEP + 3) {
            now += 86_400_000L
            assertNotNull(fake(now + 1000, now - 1000))
        }
        assertEquals(BackupService.AUTO_KEEP, service.list().count { it.auto })
        assertTrue(hand in names())
        val newest = service.list().first { it.auto }.name
        repeat(4) { service.create("manual") }
        assertEquals(BackupService.AUTO_KEEP, service.list().count { it.auto })
        assertTrue(newest in names())
        assertEquals(2, service.list().count { !it.auto })
    }

    @Test
    fun aFailedOneLeavesTheOthersAndNoHalfFile() {
        assertNotNull(fake(now + 1000, now - 1000))
        val kept = names()
        now += 86_400_000L
        for (write in listOf<(File) -> Unit>({ File(it, "x.colpkg").writeText("half"); error("disk full") }, { }, { File(it, "x").createNewFile() })) {
            assertThrows(Exception::class.java) { service.daily(now + 1000, now - 1000, {}, write) }
            assertEquals(kept, names())
            assertFalse(File(dir, ".daily").exists())
        }
        assertThrows("full", Exception::class.java) {
            service.daily(now + 1000, now - 1000, { TransferSpace().requireFree(dir, Long.MAX_VALUE / 2) }) { error("must not write") }
        }
        assertEquals(kept, names())
        assertNotNull(fake(now + 1000, now - 1000))
    }

    @Test
    fun aBackupThatFailedInTheEngineIsMadeAfterTheNextChange() {
        add("card")
        val gone = File(tmp.root, "gone")
        assertThrows(Exception::class.java) { AnkiEngine.finishBackup(AnkiEngine.startBackup(gone)) }
        assertThrows(IllegalStateException::class.java) { service.daily() }
        assertEquals(emptyList<String>(), names())
        add("another")
        now = System.currentTimeMillis()
        assertNotNull(service.daily())
    }

    @Test
    fun waitsUntilNobodyUsesTheApp() {
        val runs = AtomicInteger()
        val busy = AtomicBoolean(true)
        val daily = DailyBackup(HostLog(), busy::get, startMs = 0, idleMs = 400) { runs.incrementAndGet() }
        try {
            repeat(12) { daily.used(); Thread.sleep(60) }
            assertEquals(0, runs.get())
            Thread.sleep(700)
            assertEquals("another job holds the collection", 0, runs.get())
        } finally { daily.stop() }

        lateinit var free: DailyBackup
        var during = false
        free = DailyBackup(HostLog(), { false }, startMs = 0, idleMs = 200) {
            during = free.due
            runs.incrementAndGet(); error("disk full")
        }
        try {
            Thread.sleep(400)
            assertEquals("no timer of its own", 0, runs.get())
            assertFalse(free.due)
            free.used()
            assertTrue(free.due)
            Thread.sleep(1000)
            assertEquals(1, runs.get())
            assertTrue(during)
            assertFalse(free.due)
            assertNotNull(free.failedAt)
            free.used()
            Thread.sleep(500)
            assertEquals("not again at once", 1, runs.get())
            assertFalse("its time has not come", free.due)
        } finally { free.stop() }
        free.used()
    }
}
