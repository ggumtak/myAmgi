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

        val file = tmp.newFile()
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

    @Test fun protectsLocalValuesNotIncludedInSafetyCopyEvenWhenIncomingHasTheSameKey() {
        val destination = Prefs(tmp.newFile())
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
        for (bad in invalid) {
            assertEquals(jsonOf(), TransferPreferences.portable(bad))
            val error = assertThrows(HostError::class.java) { TransferPreferences.validate(bad) }
            assertEquals(400, error.status)
            assertThrows(HostError::class.java) { TransferPreferences.changes(settings, bad) }
        }
    }
}
