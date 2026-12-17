package com.ggumtak.myamgi.host

import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TransferPreferencesTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val settings = jsonOf(
        "theme" to "eink", "study.fontScale" to 1.15, "study.lineHeight" to 1.85,
        "study.audioRate" to 0.75, "study.speedFocusSecs" to 0, "study.twoButton" to false,
        "study.strokeSpeed.1234567890123" to 3, "study.strokeSpeed.2" to 1.25,
        "study.strokeSpeed.3" to 0.25, "study.strokeSpeed.4" to 10,
        "study.keyBindings" to mapOf(
            "showOrGood" to listOf("Space", "Enter", "DpadRight", "VolumeDown", "MediaPlayPause"),
            "redo" to listOf("Ctrl+Shift+z"), "hanjaPrev" to listOf("Shift+w"), "undo" to emptyList()
        ),
        "goal.mode" to "cards", "goal.targetCards" to 20, "pomodoro.focusMin" to 25,
        "editor.sticky.18.0" to true, "editor.lastDeckId" to 1234567890123L,
        "browser.columns.cards" to listOf("question", "answer", "cardDue", "stability"),
        "friends.day" to "2024-02-29", "friends.opened" to 2,
        "friends.album" to mapOf("토끼" to listOf("2024-02-27", "2024-02-28", "2024-02-29")),
        "friends.home" to mapOf("friend" to "토끼", "crowned" to true)
    )

    private val local = jsonOf(
        "aw_hkey" to "synthetic", "sb_access" to "synthetic", "sync.auto" to true,
        "sync.media" to false, "reminder.enabled" to true, "update.lastAutoCheck" to 1234,
        "backup.keep" to 100, "study.newSecret" to "synthetic", "friends.token" to "synthetic"
    )

    @Test fun transfersOnlyKnownSettingsAndLeavesDestinationDeviceStateUntouched() {
        val source = JsonObject(settings + local)
        val copy = TransferPreferences.portable(source)
        assertEquals(settings, copy)
        assertEquals(settings, TransferPreferences.validate(copy))

        val file = tmp.root.resolve("prefs.json")
        val destination = Prefs(file)
        destination.set(JsonObject(local + jsonOf("theme" to "dark", "study.strokeSpeed.9" to 2)))
        repeat(2) {
            val patch = TransferPreferences.changes(destination.all(), copy)
            assertFalse(patch.keys.any { it in local })
            destination.set(patch)
            assertEquals(source, Prefs(file).all())
        }
        destination.set(TransferPreferences.changes(destination.all(), jsonOf()))
        assertEquals(local, Prefs(file).all())
    }

    @Test fun legacyDailyProgressSurvivesWithoutAnAlbum() {
        val legacy = jsonOf("friends.day" to "2026-12-11", "friends.opened" to 4, "study.twoButtonMode" to true)
        assertEquals(legacy, TransferPreferences.validate(TransferPreferences.portable(legacy)))
    }

    private val wallet = mapOf("coins" to 0L, "earned" to 9_000_000_000_000_000L, "work" to 1L, "at" to 123L)
    private val place = mapOf("item" to "oak-1", "x" to 0, "y" to 1000)

    @Test fun transfersGameProgressWithNewNamesAndExactObjectFields() {
        val name = "가".repeat(10)
        val item = "a0-".repeat(8)
        val game = jsonOf(
            "friends.hatched" to 9_999_999,
            "friends.today" to mapOf("day" to "2024-03-01", "names" to listOf("수달", name)),
            "friends.album" to mapOf(name to listOf("2024-02-29"), "수달" to listOf("2024-03-01")),
            "friends.home" to mapOf("friend" to name, "crowned" to false),
            "friends.draws" to mapOf("수달" to 1, name to 999999),
            "friends.outfits" to mapOf(name to item),
            "room.start" to "2024-02-29", "room.day" to "2024-03-01", "room.goal" to item,
            "room.wallet" to wallet, "room.owned" to mapOf(item to 999, "a" to 1),
            "room.layout" to listOf(place), "room.theme" to mapOf("wall" to item, "floor" to "a"),
            "room.friends" to listOf(name, "수달", "곰")
        )
        val source = JsonObject(game + local)
        val copy = TransferPreferences.portable(source)
        assertEquals(game, TransferPreferences.validate(copy))
        val file = tmp.root.resolve("prefs.json")
        val destination = Prefs(file)
        destination.set(local)
        destination.set(TransferPreferences.changes(destination.all(), copy))
        assertEquals(source, Prefs(file).all())
    }

    @Test fun enforcesGameCollectionLimitsAtTheBoundary() {
        val names = List(201) { ('가' + it).toString() }
        val day = "2026-12-01"
        fun checkSize(key: String, max: Int, build: (Int) -> Any) {
            for (n in listOf(0, max)) {
                val valid = jsonOf(key to build(n))
                assertEquals(valid, TransferPreferences.validate(TransferPreferences.portable(valid)))
            }
            assertRejected(jsonOf(key to build(max + 1)))
        }
        checkSize("friends.album", 200) { n -> names.take(n).associateWith { listOf(day) } }
        checkSize("friends.today", 200) { n -> mapOf("day" to day, "names" to names.take(n)) }
        checkSize("friends.draws", 200) { n -> names.take(n).associateWith { 1 } }
        checkSize("friends.outfits", 200) { n -> names.take(n).associateWith { "hat-1" } }
        checkSize("room.owned", 300) { n -> (1..n).associate { "rug-$it" to 1 } }
        checkSize("room.layout", 100) { n -> List(n) { place } }
        checkSize("room.friends", 12) { n -> names.take(n) }
        val initial = jsonOf("friends.hatched" to 0, "room.goal" to "a", "room.day" to "2024-02-29")
        assertEquals(initial, TransferPreferences.validate(TransferPreferences.portable(initial)))
    }

    @Test fun rejectsInvalidGameKeysNamesItemsDatesAndNumbers() {
        for (name in listOf("", "가".repeat(11), "까치1", "a", "ㄱ", "곰 ", "곰\n")) {
            assertRejected(jsonOf("friends.album" to mapOf(name to listOf("2024-02-29"))))
            assertRejected(jsonOf("friends.home" to mapOf("friend" to name, "crowned" to true)))
            assertRejected(jsonOf("friends.draws" to mapOf(name to 2)))
            assertRejected(jsonOf("friends.outfits" to mapOf(name to "hat")))
            assertRejected(jsonOf("room.friends" to listOf(name)))
        }
        for (id in listOf("", "A", "hat_1", "../rug", "모자", "a".repeat(25))) {
            assertRejected(jsonOf("friends.outfits" to mapOf("곰" to id)))
            assertRejected(jsonOf("room.goal" to id))
            assertRejected(jsonOf("room.owned" to mapOf(id to 1)))
            assertRejected(jsonOf("room.layout" to listOf(place + ("item" to id))))
            assertRejected(jsonOf("room.theme" to mapOf("wall" to "ok", "floor" to id)))
        }
        for (day in listOf("2026-02-29", "2026-1-01", "2026-04-31", "2026-01-01T00:00Z")) {
            for (key in listOf("room.day", "room.start")) assertRejected(jsonOf(key to day))
        }
        fun checkNumbers(key: String, field: String, low: Int, high: Int) {
            for (bad in listOf(low - 1, high + 1, "1", 1.0, 1.5, true, null, mapOf("token" to 1))) {
                assertRejected(jsonOf(key to mapOf(field to bad)))
            }
        }
        checkNumbers("friends.draws", "곰", 1, 999999)
        checkNumbers("room.owned", "rug", 1, 999)
        for (bad in listOf(-1, 10_000_000, Long.MAX_VALUE, "1", 1.0, 1.5, null, true, mapOf("x" to 1))) {
            assertRejected(jsonOf("friends.hatched" to bad))
        }
        for (bad in listOf(-1, 9_000_000_000_000_001L, Long.MAX_VALUE, "1", 1.0, 1.5, null, true)) {
            assertRejected(jsonOf("room.wallet" to (wallet + ("at" to bad))))
        }
        for (bad in listOf(-1, 1001, "10", 1.0, 1.5, null, true)) {
            assertRejected(jsonOf("room.layout" to listOf(place + ("x" to bad))))
            assertRejected(jsonOf("room.layout" to listOf(place + ("y" to bad))))
        }
        for (bad in listOf(
            jsonOf("friends.token" to "synthetic"), jsonOf("room.token" to 1),
            jsonOf("room.goal" to 1), jsonOf("room.day" to null),
            jsonOf("friends.outfits" to mapOf("곰" to 1)),
            jsonOf("friends.today" to mapOf("day" to "2026-02-29", "names" to listOf("곰"))),
            jsonOf("friends.today" to mapOf("day" to "2026-12-16", "names" to listOf("곰", "곰"))),
            jsonOf("friends.today" to mapOf("day" to "2026-12-16", "names" to listOf("곰"), "extra" to 1)),
            jsonOf("room.wallet" to (wallet - "coins")), jsonOf("room.wallet" to (wallet + ("token" to 0))),
            jsonOf("room.layout" to place), jsonOf("room.layout" to listOf(place - "y")),
            jsonOf("room.layout" to listOf(place + ("token" to 1))),
            jsonOf("room.theme" to mapOf("wall" to "blue")),
            jsonOf("room.theme" to mapOf("wall" to "blue", "floor" to "wood", "token" to 1)),
            jsonOf("room.friends" to listOf("곰", "곰")), jsonOf("room.friends" to listOf(1))
        )) assertRejected(bad)
    }

    @Test fun protectsLocalValuesNotIncludedInSafetyCopyEvenWhenIncomingHasTheSameKey() {
        val destination = Prefs(tmp.root.resolve("prefs.json"))
        val unsupported = jsonOf(
            "study.keyBindings" to mapOf("showOrGood" to listOf("SpecialReaderButton")),
            "theme" to "future-theme"
        )
        destination.set(JsonObject(unsupported + jsonOf("study.strokeSpeed.9" to 3)))
        val safety = TransferPreferences.portable(destination.all())
        assertEquals(jsonOf("study.strokeSpeed.9" to 3), safety)
        for (incoming in listOf(jsonOf(), settings, settings, safety)) {
            val patch = TransferPreferences.changes(destination.all(), incoming)
            assertFalse(patch.keys.any { it in unsupported })
            assertEquals(JsonObject(incoming + unsupported), destination.set(patch))
        }

        val known = jsonOf("study.keyBindings" to mapOf("good" to listOf("Space")))
        assertEquals(settings, TransferPreferences.changes(known, settings))
    }

    @Test fun rejectsUnknownKeysAndInvalidTypesEvenInsideKnownValues() {
        val invalid = listOf(
            local,
            jsonOf("theme" to "custom"),
            jsonOf("study.twoButton" to "true"),
            jsonOf("goal.targetCards" to 1001),
            jsonOf("study.fontScale" to "1.1"),
            jsonOf("study.strokeSpeed.4" to 0.24),
            jsonOf("study.strokeSpeed.4" to 10.01),
            jsonOf("study.strokeSpeed.4" to "2.7"),
            jsonOf("study.strokeSpeed.03" to 2),
            jsonOf("study.strokeSpeed.9999999999999999999" to 2),
            jsonOf("study.strokeSpeed.4.secret" to 2),
            jsonOf("editor.sticky.1.0" to 1),
            jsonOf("study.keyBindings" to mapOf("good" to listOf("secret-key"))),
            jsonOf("study.keyBindings" to mapOf("token" to listOf("x"))),
            jsonOf("study.keyBindings" to mapOf("good" to listOf("Ctrl+2"))),
            jsonOf("browser.columns.notes" to listOf("question", "token")),
            jsonOf("friends.home" to mapOf("friend" to "토끼", "crowned" to true, "token" to "synthetic")),
            jsonOf("friends.album" to mapOf("곰" to listOf("2026-02-29"))),
            jsonOf("friends.album" to mapOf("곰" to listOf("2026-02-28", "2026-02-28"))),
            jsonOf("friends.album" to mapOf("토끼" to listOf(mapOf("token" to "synthetic")))),
            jsonOf("friends.opened" to 7),
            jsonOf("friends.day" to null)
        )
        for (bad in invalid) assertRejected(bad)
    }

    private fun assertRejected(bad: JsonObject) {
        if ("room.start" in bad) assertThrows(HostError::class.java) { TransferPreferences.portable(bad) }
        else assertEquals(jsonOf(), TransferPreferences.portable(bad))
        val error = assertThrows(HostError::class.java) { TransferPreferences.validate(bad) }
        assertEquals(400, error.status)
        assertThrows(HostError::class.java) { TransferPreferences.changes(settings, bad) }
    }
}
