package com.ggumtak.myamgi.host

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import java.time.LocalDate

/** Version 1 only transfers explicit, typed UI settings. Never export the prefs file or a namespace. */
internal object TransferPreferences {
    private fun valid(key: String, value: JsonElement): Boolean {
        val ok = rule(key)?.invoke(value) == true
        if (!ok && JlptTransferPreferences.rule(key) != null) {
            throw HostError.badRequest("이전 파일의 앱 설정 형식이 올바르지 않습니다.", "transfer_jlpt_invalid")
        }
        return ok
    }

    fun portable(all: JsonObject): JsonObject {
        ProfileLedger.checkGroup(all)
        val portable = JsonObject(all.filter { (key, value) -> valid(key, value) })
        if (ProfileLedger.KEY in all || ProfileLedger.HISTORY in all || "room.start" in all) {
            // Never produce a partial profile, even when an unrelated preference can be filtered out.
            if (all.keys.any { ProfileLedger.protectedKey(it) && rule(it) != null && it !in portable }) {
                throw HostError.badRequest("저장된 기록을 안전하게 이전할 수 없습니다.", "invalid-profile")
            }
        }
        return portable
    }

    fun validate(input: JsonObject): JsonObject {
        if (input.any { (key, value) -> !valid(key, value) }) {
            throw HostError.badRequest("이전 파일의 앱 설정 형식이 올바르지 않습니다.", "invalid-transfer-preferences")
        }
        ProfileLedger.checkGroup(input)
        return input
    }

    /** A value absent from the safety copy (e.g. an unknown remote key binding) must survive replacement. */
    fun changes(current: JsonObject, incoming: JsonObject): JsonObject = buildJsonObject {
        val backedUp = portable(current)
        for (key in backedUp.keys) {
            if (key !in incoming) put(key, JsonNull)
        }
        for ((key, value) in validate(incoming)) {
            if (key !in current || key in backedUp) put(key, value)
        }
    }

    private val stroke = Regex("""study\.strokeSpeed\.([1-9][0-9]{0,18})""")
    private val sticky = Regex("""editor\.sticky\.([1-9][0-9]{0,18})\.(?:0|[1-9][0-9]{0,4})""")
    private fun Regex.hasId(key: String) = matchEntire(key)?.groupValues?.get(1)?.toLongOrNull() != null

    // See studyPrefs.ts and SettingsView. Only explicitly saved choices are transferred.
    private fun rule(key: String): ((JsonElement) -> Boolean)? = when (key) {
        "study.twoButton", "study.twoButtonMode", "study.leftHanded", "study.tapToFlip",
        "study.swipeToGrade", "study.hanjaTap", "study.keepScreenOn", "study.autoPlayAudio",
        "study.soundEffects", "study.haptics", "study.speedFocusAutoReveal", "study.volumeKeys",
        "study.whiteboardPenOnly", "study.whiteboardGrid", "pomodoro.enabled", "decks.dueOnly",
        "editor.toolbarExpanded", "browser.sortReverse" -> ::boolean
        "theme" -> { v -> v.text() in setOf("auto", "light", "dark", "eink") }
        "study.fontScale" -> decimal(0.75..1.75)
        "study.lineHeight" -> decimal(1.3..2.0)
        "study.audioRate" -> decimal(0.5..2.0)
        "study.speedFocusSecs" -> { v -> v.number()?.intOrNull.let { it == 0 || it in 5..120 } }
        "pomodoro.focusMin" -> integer(1..180)
        "pomodoro.breakMin" -> integer(1..120)
        "goal.mode" -> { v -> v.text() in setOf("cards", "allDue") }
        "goal.targetCards" -> integer(5..1000)
        "decks.sort" -> { v -> v.text() in setOf("name", "due") }
        "editor.lastDeckId", "editor.lastNotetypeId" -> { v -> (v.number()?.longOrNull ?: 0L) > 0 }
        "friends.day", "room.start", "room.day" -> ::day
        "friends.opened" -> integer(0..6) // Last day from the original six-egg version.
        "friends.album" -> entries(200, name::matches) { days ->
            days is JsonArray && days.size in 1..3 && days.all(::day) && days.distinct().size == days.size
        }
        "friends.home" -> { v ->
            v is JsonObject && v.size == 2 && v["friend"]?.text()?.matches(name) == true && boolean(v["crowned"])
        }
        "friends.hatched" -> exactInteger(0L..9_999_999L)
        "friends.today" -> { v ->
            v is JsonObject && v.size == 2 && v["day"]?.let(::day) == true && names(v["names"], 200)
        }
        "friends.draws" -> entries(200, name::matches, exactInteger(1L..999999L))
        "friends.outfits" -> entries(200, name::matches, ::item)
        "room.goal" -> ::item
        ProfileLedger.KEY -> ProfileLedger::valid
        ProfileLedger.HISTORY -> ProfileLedger::validHistory
        "room.wallet" -> { v -> v is JsonObject && v.keys == walletFields && v.values.all(walletAmount) }
        "room.owned" -> entries(300, itemId::matches, exactInteger(1L..999L))
        "room.layout" -> { v ->
            v is JsonArray && v.size <= 100 && v.all { entry ->
                entry is JsonObject && entry.size == 3 && item(entry["item"]) &&
                    entry["x"]?.let(coordinate) == true && entry["y"]?.let(coordinate) == true
            }
        }
        "room.theme" -> { v ->
            v is JsonObject && v.size == 2 && item(v["wall"]) && item(v["floor"])
        }
        "room.friends" -> { v -> names(v, 12) }
        "study.keyBindings" -> ::bindings
        "browser.sortColumn" -> { v -> v.text().let { it == "" || it in columns } }
        "browser.columns.cards", "browser.columns.notes" -> { v ->
            v is JsonArray && v.size in 1..columns.size &&
                v.all { it.text() in columns } && v.distinct().size == v.size
        }
        else -> when {
            stroke.hasId(key) -> decimal(0.25..10.0)
            sticky.hasId(key) -> ::boolean
            else -> JlptTransferPreferences.rule(key)
        }
    }

    private fun JsonElement.text() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonElement.number() = (this as? JsonPrimitive)?.takeUnless { it.isString }
    private fun boolean(v: JsonElement?) = v == JsonPrimitive(true) || v == JsonPrimitive(false)
    private fun integer(range: IntRange): (JsonElement) -> Boolean = { it.number()?.intOrNull in range }
    private fun exactInteger(range: LongRange): (JsonElement) -> Boolean =
        { it.number()?.content?.toLongOrNull() in range }
    private fun decimal(range: ClosedRange<Double>): (JsonElement) -> Boolean =
        { it.number()?.doubleOrNull?.let(range::contains) == true }

    private val name = Regex("[가-힣]{1,10}")
    private val itemId = Regex("[a-z0-9-]{1,24}")
    private val walletFields = setOf("coins", "earned", "work", "at")
    private val walletAmount = exactInteger(0L..9_000_000_000_000_000L)
    private val coordinate = exactInteger(0L..1000L)
    private fun names(v: JsonElement?, limit: Int) = v is JsonArray && v.size <= limit &&
        v.all { it.text()?.matches(name) == true } && v.distinct().size == v.size
    private fun item(v: JsonElement?) = v?.text()?.matches(itemId) == true
    private fun day(v: JsonElement): Boolean {
        val date = v.text() ?: return false
        return date.length == 10 && runCatching { LocalDate.parse(date) }.isSuccess
    }
    private fun entries(
        limit: Int, validKey: (String) -> Boolean, validValue: (JsonElement) -> Boolean
    ): (JsonElement) -> Boolean = { v ->
        v is JsonObject && v.size <= limit && v.all { (key, value) -> validKey(key) && validValue(value) }
    }

    private val columns = setOf(
        "question", "answer", "deck", "cardDue", "cardIvl", "noteFld", "note", "template", "noteTags",
        "cardEase", "difficulty", "stability", "retrievability", "cardReps", "cardLapses",
        "originalPosition", "noteCrt", "noteMod", "cardMod"
    )

    // keybindings.ts. Only bindable key names or a single printable character, never arbitrary text.
    private val actions = setOf(
        "showOrGood", "showOrAgain", "again", "hard", "good", "easy", "undo", "redo", "scrollUp",
        "scrollDown", "replayAudio", "stopAudio", "editNote", "mark", "buryCard", "buryNote",
        "suspendCard", "suspendNote", "whiteboard", "help", "pomodoro", "hanjaOpen", "hanjaNext", "hanjaPrev"
    )
    private val keyToken = Regex(
        """(?:Ctrl\+)?(?:Shift\+)?(?:[^\p{C}\p{Z}]|Space|Enter|Backspace|Delete|Home|End|Insert|ContextMenu|""" +
            """F(?:[1-9]|1[0-9]|2[0-4])|(?:Page|Volume)(?:Up|Down)|(?:Arrow|Dpad)(?:Up|Down|Left|Right)|""" +
            """Media(?:PlayPause|TrackNext|TrackPrevious|Stop))"""
    )
    private val flag = Regex("""Ctrl\+[0-7]""")
    private fun bindings(v: JsonElement): Boolean {
        val used = mutableSetOf<String>()
        return v is JsonObject && v.all { (action, keys) ->
            action in actions && keys is JsonArray && keys.size <= 128 && keys.all {
                val token = it.text()
                token != null && keyToken.matches(token) && !flag.matches(token) && used.add(token)
            }
        }
    }
}
