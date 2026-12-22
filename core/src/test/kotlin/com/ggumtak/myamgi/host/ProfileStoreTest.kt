package com.ggumtak.myamgi.host

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.MessageDigest

internal fun sampleProfile(): JsonObject {
    val empty = "0"
    val doc = jsonOf(
        "v" to 2, "rev" to "1", "tx" to "1".repeat(32), "open" to empty, "prior" to empty,
        "bal" to empty, "gross" to empty, "spent" to empty, "ink" to empty, "anchor" to empty,
        "work" to empty, "at" to empty, "origin" to empty, "welcome" to empty, "fence" to null,
        "last" to jsonOf("gross" to empty, "spent" to empty, "work" to empty),
        "stamp" to listOf("a".repeat(32), "b".repeat(32), empty, empty), "phase" to 0,
        "exp" to List(73) { empty }, "used" to empty, "duty" to empty, "all" to List(30) { empty },
        "order" to emptyList<Int>(), "over" to emptyList<Int>(), "levels" to emptyList<Int>(),
        "tools" to List(4) { empty }, "part" to 0, "grade" to empty, "tap" to listOf(empty, 0, 1, 0),
        "pin" to listOf("B", 0, "1"), "options" to listOf(true, false, "auto"), "notice" to false
    )
    return jsonOf(
        ProfileLedger.KEY to doc, "room.goal" to "v2", "room.start" to "2026-12-01",
        "room.day" to "2026-12-01", "friends.hatched" to 0
    )
}

class ProfileStoreTest {
    @get:Rule val tmp = TemporaryFolder()
    private val file get() = tmp.root.resolve("prefs.json")
    private val prefs by lazy { Prefs(file) }
    private val platform = object : Platform {
        override fun info() = PlatformInfo("android", "test", 99, "pro", "test")
        override fun elapsedMs() = 1024L
    }
    private var count = 0L
    private fun store() = ProfileStore(tmp.root, prefs, platform) { ActivitySummary(count, 123L, count) }
    private val sample = sampleProfile()
    private val saved = sample.getValue(ProfileLedger.KEY).jsonObject
    private fun request(snapshot: JsonObject, patch: JsonObject = sample, rev: String = "0") =
        jsonOf("epoch" to snapshot["epoch"], "generation" to snapshot["generation"], "rev" to rev, "patch" to patch, "reconcile" to true)

    @Test fun unrelatedJlptDataCannotBlockProfileCommitButExportStillValidatesIt() {
        val store = store()
        val future = jsonOf("jlpt.practice.v1" to jsonOf("future" to "x".repeat(1_000_001)))
        prefs.set(future)
        store.commit(request(store.snapshot(true)))
        assertEquals(saved, prefs.all()[ProfileLedger.KEY])
        assertEquals(future["jlpt.practice.v1"], prefs.all()["jlpt.practice.v1"])
        assertThrows(HostError::class.java) { TransferPreferences.portable(prefs.all()) }
    }

    @Test fun compareAndSwapSurvivesSettingsAndRejectsRetiredAndLostResponses() {
        val store = store()
        val snap = store.snapshot(true)
        assertEquals("1024", snap.getValue("stamp").jsonArray[2].toString().trim('"'))
        prefs.set(jsonOf("theme" to "dark"))
        store.commit(request(snap))
        assertEquals("dark", prefs.all().str("theme"))
        val bytes = file.readBytes()
        assertEquals(409, assertThrows(HostError::class.java) { store.commit(request(snap)) }.status)
        val fresh = store.snapshot(false)
        assertEquals(saved, fresh.getValue("prefs").jsonObject[ProfileLedger.KEY])
        val patch = jsonOf(ProfileLedger.KEY to JsonObject(saved + jsonOf("rev" to "2", "tx" to "2".repeat(32))))
        store.swapped()
        assertThrows(HostError::class.java) { store.commit(request(fresh, patch, "1")) }
        assertArrayEquals(bytes, file.readBytes())
        val restart = store().snapshot(false)
        assertEquals(fresh.getValue("stamp").jsonArray[0], restart.getValue("stamp").jsonArray[0])
        assertNotEquals(fresh["epoch"], restart["epoch"])
    }

    @Test fun aFullDiskAfterTheReplacementLeavesOnlyTheBoundaryPending() {
        val store = store()
        prefs.set(sample)
        count = 7
        val obstacle = tmp.root.resolve(".prefs.json.tmp")
        assertEquals("done", store.replace { count = 100; assertTrue(obstacle.mkdir()); "done" })
        assertTrue(obstacle.delete())
        // The next read closes it. Imported history earns nothing.
        val history = store.snapshot(true).getValue("prefs").jsonObject.getValue(ProfileLedger.HISTORY).jsonObject
        assertEquals("100", history.str("base"))
        assertEquals("7", history.str("credit"))
    }

    @Test fun invalidOrIncompleteLedgerCannotBePartiallyExported() {
        assertEquals(sample, TransferPreferences.validate(TransferPreferences.portable(sample)))
        val huge = "987654321".repeat(55)
        val big = JsonObject(saved + jsonOf("bal" to huge, "gross" to huge, "welcome" to "1",
            "used" to "58320000000000", "duty" to "64800000"))
        assertTrue(ProfileLedger.valid(big))
        for (bad in listOf(
            jsonOf("bal" to huge, "gross" to huge), jsonOf("duty" to "1"), jsonOf("at" to "9007199254740992"),
            jsonOf("tap" to listOf("1", 0, 1, 0)), jsonOf("tap" to listOf("0", 500, 1, 0)),
            jsonOf("tap" to listOf("5", 500, 3, 8000)),
            jsonOf("rev" to "01"), jsonOf("bal" to 0), jsonOf("used" to "-1"), jsonOf("spent" to "1"),
            jsonOf("bal" to "1"), jsonOf("ink" to "1"), jsonOf("rev" to "1".repeat(8193)),
            jsonOf("exp" to List(72) { "0" }), jsonOf("tx" to "f"), jsonOf("tools" to listOf("0")),
            jsonOf("order" to listOf(0, 0), "levels" to listOf("1", "2")), jsonOf("part" to 7),
            jsonOf("pin" to listOf("A", 0, "1")), jsonOf("tap" to listOf("1", 3, 1, 4)),
            jsonOf("surplus" to "0"), jsonOf("v" to 3)
        )) {
            val invalid = JsonObject(sample + (ProfileLedger.KEY to JsonObject(saved + bad)))
            assertThrows(HostError::class.java) { TransferPreferences.validate(invalid) }
            assertThrows(HostError::class.java) { TransferPreferences.portable(invalid) }
        }
        assertThrows(HostError::class.java) { TransferPreferences.portable(JsonObject(sample - ProfileLedger.KEY)) }
        assertThrows(HostError::class.java) {
            TransferPreferences.validate(JsonObject(sample + jsonOf("room.wallet" to jsonOf())))
        }
    }

    @Test fun interruptedHistoryReplacementPersistsBoundaryAndPreservesPendingActivity() {
        prefs.set(sample)
        val store = store()
        val before = store.snapshot(false)
        count = 12
        assertThrows(IllegalStateException::class.java) {
            store.replace { count = 3700; error("interrupted") }
        }
        val closed = prefs.all().getValue(ProfileLedger.HISTORY).jsonObject
        assertEquals("3700", closed.str("base"))
        // Simulate a kill after the database swap but before the finally block.
        prefs.set(jsonOf(ProfileLedger.HISTORY to JsonObject(closed + ("base" to JsonNull))))
        val after = store().snapshot(true)
        val h = after.getValue("prefs").jsonObject.getValue(ProfileLedger.HISTORY).jsonObject
        assertEquals("12", h.str("credit"))
        assertEquals("3700", h.str("base"))
        assertNotEquals(before["generation"], after["generation"])
        count = 3701
        store.replace { count = 5 }
        assertEquals("13", prefs.all().getValue(ProfileLedger.HISTORY).jsonObject.str("credit"))
        assertThrows(HostError::class.java) { store.commit(request(before, sample, "1")) }
    }

    @Test fun transferredLegacyProfilesCarryAnUnambiguousBoundary() {
        val store = store()
        count = 500
        val archive = jsonOf("room.wallet" to jsonOf("at" to 490))
        val older = jsonOf("friends.hatched" to 0)
        for ((incoming, base) in listOf(archive to "490", older to "500")) {
            val patch = store.transferPatch(incoming, incoming)
            val h = patch.getValue(ProfileLedger.HISTORY).jsonObject
            assertEquals(base, h.str("base"))
            assertEquals("0", h.str("credit"))
            assertEquals(patch, store.transferPatch(patch, patch))
        }
        assertEquals(sample, store.transferPatch(sample, sample))
    }

    @Test fun activityCannotBeCreditedByOrdinaryWritesOrAboveTheObservedPrefix() {
        val store = store()
        prefs.set(sample)
        val bytes = file.readBytes()
        fun attempt(at: Int, work: Int, reconcile: Boolean) {
            val next = JsonObject(saved + jsonOf(
                "tx" to "2".repeat(32), "rev" to "2", "at" to at.toString(), "work" to work.toString(),
                "exp" to List(73) { if (it == 71) (work * 900000).toString() else "0" }
            ))
            val req = request(store.snapshot(true), jsonOf(ProfileLedger.KEY to next), "1")
            store.commit(JsonObject(req + jsonOf("reconcile" to reconcile)))
        }
        count = 1
        assertThrows(HostError::class.java) { attempt(1, 1, false) }
        assertThrows(HostError::class.java) { attempt(2, 2, true) }
        assertThrows(HostError::class.java) { attempt(1, 2, true) }
        assertArrayEquals(bytes, file.readBytes())
        attempt(1, 1, true)
        assertEquals("1", prefs.all().getValue(ProfileLedger.KEY).jsonObject.str("work"))
    }

    @Test fun inPlaceMigrationConservesTheOpeningAndCannotReplayAfterReplacement() {
        val store = store()
        val wallet = jsonOf("work" to 3, "at" to 3, "coins" to 20, "earned" to 40)
        prefs.set(JsonObject(sample - ProfileLedger.KEY + jsonOf(
            "room.wallet" to wallet, "room.goal" to "a00000000000300000000014"
        )))
        count = 3
        val unit = ProfileLedger.unit
        val opening = (unit * 20.toBigInteger()).toString()
        val earned = (unit * 40.toBigInteger()).toString()
        val data = JsonObject(saved + jsonOf(
            "anchor" to "3", "work" to "3", "at" to "3", "open" to "20", "prior" to earned,
            "bal" to opening, "gross" to earned, "welcome" to "3", "notice" to true,
            "exp" to List(73) { if (it == 71) "2700000" else "0" }
        ))
        fun migrate(s: JsonObject) = store.commit(request(store.snapshot(true),
            jsonOf(ProfileLedger.KEY to s, "room.goal" to "v2", "room.wallet" to null)))
        val bytes = file.readBytes()
        val extra = JsonObject(data + jsonOf("welcome" to "4", "exp" to List(73) { if (it == 71) "3600000" else "0" }))
        assertThrows(HostError::class.java) { migrate(extra) }
        assertThrows(HostError::class.java) { migrate(JsonObject(data + jsonOf("open" to "0", "bal" to "0"))) }
        assertArrayEquals(bytes, file.readBytes())
        migrate(data)
        assertNull(prefs.all()["room.wallet"])
        val after = file.readBytes()
        val replay = JsonObject(extra + jsonOf("tx" to "2".repeat(32), "rev" to "2"))
        assertThrows(HostError::class.java) { store.commit(request(store.snapshot(true), jsonOf(ProfileLedger.KEY to replay), "1")) }
        assertArrayEquals(after, file.readBytes())
        store.replace { count = 0 }
        val next = JsonObject(data + jsonOf("at" to "0", "rev" to "2", "tx" to "2".repeat(32)))
        store.commit(request(store.snapshot(true), jsonOf(ProfileLedger.KEY to next), "1"))
        assertNull(prefs.all()[ProfileLedger.HISTORY])
        assertEquals(next, prefs.all()[ProfileLedger.KEY])
    }

    @Test fun changedPrefixAndRegressingReceiptsAreRejectedWithoutWriting() {
        val old = JsonObject(saved + jsonOf(
            "all" to List(30) { if (it < 2) "1" else "0" }, "order" to listOf(0, 1),
            "levels" to listOf("1", "1"), "tools" to listOf("1", "0", "0", "0"),
            "work" to "40", "anchor" to "40", "at" to "40",
            "last" to jsonOf("work" to "40", "gross" to "0", "spent" to "0")
        ))
        val store = store()
        count = 40
        prefs.set(JsonObject(sample + jsonOf(ProfileLedger.KEY to old, "room.owned" to jsonOf("m00" to 1))))
        val bytes = file.readBytes()
        val snap = store.snapshot(true)
        val next = JsonObject(old + jsonOf("rev" to "2", "tx" to "2".repeat(32)))
        for (change in listOf(
            jsonOf("order" to listOf(1, 0)), jsonOf("levels" to listOf("0", "1")),
            jsonOf("tools" to saved["tools"]), jsonOf("last" to saved["last"])
        )) {
            val patch = jsonOf(ProfileLedger.KEY to JsonObject(next + change))
            assertThrows(HostError::class.java) { store.commit(request(snap, patch, "1")) }
        }
        val removed = jsonOf(ProfileLedger.KEY to next, "room.owned" to null)
        assertThrows(HostError::class.java) { store.commit(request(snap, removed, "1")) }
        assertArrayEquals(bytes, file.readBytes())
        store.commit(request(snap, jsonOf(ProfileLedger.KEY to next), "1"))
    }

    @Test fun existingDamagedFileIsPreservedEvenWithWarmCache() {
        prefs.set(sample)
        for (bytes in listOf(byteArrayOf(), "{".toByteArray(), "[]".toByteArray(), byteArrayOf(0xFF.toByte()))) {
            file.writeBytes(bytes)
            assertThrows(HostError::class.java) { Prefs(file).all() }
            assertThrows(HostError::class.java) { prefs.set(jsonOf("theme" to "light")) }
            assertArrayEquals(bytes, file.readBytes())
        }
    }

    private fun bundle(name: String, version: String, protocol: Int = 2) = tmp.newFolder(name).also { dir ->
        File(dir, "index.html").writeText(version)
        File(dir, "card-frame.html").writeText("frame")
        File(dir, "entry.js").writeText("ready()")
        File(dir, UiBundle.VERSION_FILE).writeText(jsonOf(
            "version" to version, "minBuild" to 99, "profileProtocol" to protocol, "flavor" to "pro"
        ).toString())
        val hashes = dir.listFiles()!!.associate { f ->
            f.name to MessageDigest.getInstance("SHA-256").digest(f.readBytes()).joinToString("") { "%02x".format(it) }
        }
        File(dir, UiBundle.CHECKS).writeText(jsonOf(*hashes.toList().toTypedArray()).toString())
    }

    @Test fun interruptedInstallCorruptCacheAndWatchdogRollbackUseCompatibleBuiltIn() {
        prefs.set(sample)
        val bytes = file.readBytes()
        val builtIn = DirAssetSource(bundle("builtin", "2.0.99"))
        val active = bundle("active", "2.0.100")
        val previous = tmp.root.resolve("previous")
        fun ui(build: Int = 99) = UiBundle(builtIn, active, build, "pro", requireProtocol = true)
        assertFalse(ui(98).otaActive())
        assertTrue(ui().otaActive())
        val partial = bundle("partial", "2.0.101")
        File(partial, "entry.js").delete()
        assertThrows(IllegalStateException::class.java) { UiBundle.install(partial, active, previous) }
        assertEquals("2.0.100", ui().version())
        assertTrue(active.renameTo(previous))
        assertEquals("2.0.99", ui().version())
        UiBundle.install(bundle("new", "2.0.102"), active, previous)
        assertEquals("2.0.102", ui().version())
        File(active, "entry.js").writeText("broken")
        assertEquals("2.0.99", ui().version())
        UiBundle.install(bundle("old", "2.0.103", 1), active, previous)
        assertFalse(ui().otaActive())
        assertFalse(UiBundle(builtIn, active).otaActive())
        UiBundle.install(bundle("valid", "2.0.104"), active, previous)
        val live = ui()
        assertTrue(live.otaActive())
        assertTrue(active.deleteRecursively())
        assertEquals("2.0.99", live.version())
        assertArrayEquals(bytes, file.readBytes())
    }
}
