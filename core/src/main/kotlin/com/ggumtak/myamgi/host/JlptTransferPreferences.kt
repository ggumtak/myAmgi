package com.ggumtak.myamgi.host

import kotlinx.serialization.json.*
import java.net.IDN
import java.net.URI
import java.net.URLDecoder
import java.time.LocalDate

/** Durable device records only. Collection config stays in the Anki package. Never rewrite rows or IDs. */
internal object JlptTransferPreferences {
    private const val SAFE = 9_007_199_254_740_991L
    private val stamp = Regex("0|[1-9][0-9]{0,18}")
    private val positiveId = Regex("[1-9][0-9]{0,18}")
    private val hex = Regex("[a-f0-9]{24}")
    private val award = Regex("[A-Za-z0-9.]{1,64}")
    private val choice = Regex("[a-zA-Z0-9_-]{1,48}")
    private val month = Regex("0[1-9]|1[0-2]")
    private val levels = setOf("N1", "N2", "N3", "N4", "N5")
    private val skills = setOf("reading", "listening")

    fun rule(key: String): ((JsonElement) -> Boolean)? = when (key) {
        "jlpt.showHome" -> { v -> v.bool() }
        "jlpt.kanjiWeekly" -> { v -> v.number() in 1L..9999 }
        "jlpt.words", "jlpt.grammar" -> { v -> v.number() in 0L..9999 }
        "jlpt.minutes" -> { v -> v.number() in 1L..1440 }
        "jlpt.weeks" -> { v -> v.number() in 0L..52 }
        "jlpt.bookMinutes.v1" -> { v -> v is JsonObject && v.all { day(it.key) && it.value.number() in 1L..1440 } }
        "jlpt.goalClock.v1" -> ::clocks
        "jlpt.milestones.v1" -> ::milestones
        "jlpt.ear1" -> ::ear
        "jlpt.attempts.v1" -> ::attempts
        "jlpt.practice.v1" -> { v -> journal(v, practice = true) }
        "jlpt.mock.v1" -> { v -> journal(v, practice = false) }
        else -> null
    }

    private fun JsonElement?.text() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonElement?.matches(pattern: Regex) = text()?.matches(pattern) == true
    private fun JsonElement?.bool() = this == JsonPrimitive(true) || this == JsonPrimitive(false)
    private fun JsonElement?.number() = (this as? JsonPrimitive)?.takeUnless { it.isString }
        ?.content?.toLongOrNull()?.takeIf { it in -SAFE..SAFE }
    private fun JsonElement?.at() = number() in 1L..SAFE
    private fun JsonObject.fields(required: Set<String>, vararg optional: String) =
        keys.containsAll(required) && keys.all { it in required || it in optional }

    private fun day(s: String?): Boolean = s != null && s.length == 10 &&
        runCatching { LocalDate.parse(s).toString() == s }.getOrDefault(false)

    private fun clocks(v: JsonElement): Boolean {
        if (v !is JsonObject || v.keys != setOf("entries")) return false
        val entries = v["entries"] as? JsonArray ?: return false
        val seen = mutableSetOf<Triple<String?, String?, String?>>()
        // Device clocks can disagree or move backwards after an observation. Preserve the
        // timestamp verbatim. The web reader decides when the observation is usable.
        return entries.size <= 32 && entries.all { e ->
            e is JsonObject && e.keys == setOf("stamp", "level", "examDate", "at") &&
                e["stamp"].matches(stamp) && e["level"].text() in levels && day(e["examDate"].text()) &&
                e["at"].at() && seen.add(Triple(e["stamp"].text(), e["level"].text(), e["examDate"].text()))
        }
    }

    private fun milestones(v: JsonElement): Boolean {
        val seen = mutableSetOf<String?>()
        return v is JsonArray && v.size <= 1024 && v.all { item ->
            item is JsonObject && item.keys == setOf("id", "title") &&
                item["id"].matches(award) && seen.add(item["id"].text()) &&
                item["title"].text()?.let { title ->
                    title.length in 1..256 && title.none { it.isISOControl() || it == '<' || it == '>' }
                } == true
        }
    }

    private fun ear(v: JsonElement): Boolean {
        if (v !is JsonObject || v.keys != setOf("stamp", "ids") || !v["stamp"].matches(stamp)) return false
        val ids = v["ids"] as? JsonArray ?: return false
        return ids.size <= 100 && ids.all { it.matches(positiveId) } && ids.distinct().size == ids.size
    }

    private fun attempts(v: JsonElement): Boolean {
        if (v !is JsonObject || v.keys != setOf("collection", "writer", "months") || !v["writer"].matches(hex)) return false
        val key = v["collection"].text()?.split('/', limit = 2) ?: return false
        if (key.size != 2 || !stamp.matches(key[0]) || !positiveId.matches(key[1])) return false
        val months = v["months"] as? JsonObject ?: return false
        return months.size <= 12 && months.all { (slot, rows) ->
            month.matches(slot) && rows is JsonArray && rows.size <= 1024 && rows.all { row(it, slot) }
        }
    }

    // v1 positions: kanji_reading, orthography, context_defined, paraphrase, usage, word_formation,
    // grammar_form, sentence_arrangement, passage_blank. Refer to questions/types.ts and storage.ts.
    private fun row(v: JsonElement, slot: String): Boolean {
        if (v !is JsonArray || v.size !in 8..10 || !v[0].at() || v[2].number() !in 1L..SAFE ||
            v[3].number() !in 0L..8 || v[4].number() !in 1L..5 || v[7].number() !in 0L..SAFE) return false
        val date = v[1].number()?.toString() ?: return false
        if (date.length != 8 || date.substring(4, 6) != slot ||
            !day(date.take(4) + "-" + slot + "-" + date.takeLast(2))) return false
        val flags = v[6].number()?.takeIf { it in 0..5 }?.toInt() ?: return false
        if (flags >= 4 && v[5] != JsonNull || flags < 4 && !v[5].matches(choice)) return false
        if (v.size >= 9) {
            val reason = v[8].number() ?: return false
            // unpack() accepts an explicit absent reason even without a final score.
            // merge() copies these older synced tuples into the local journal verbatim.
            if (reason !in -1..4 || (flags and 2 != 0 && reason != -1L)) return false
        }
        return v.size < 10 || flags and 1 != 0 && v[9].number() in 0L..100
    }

    private fun journal(v: JsonElement, practice: Boolean): Boolean {
        if (v !is JsonObject || v.keys != setOf("stamp", "writer", "records") ||
            !v["stamp"].matches(stamp) || !v["writer"].matches(hex)) return false
        val records = v["records"] as? JsonObject ?: return false
        fun valid(key: String, max: Int, check: (JsonObject) -> Boolean): Boolean {
            val rows = records[key] as? JsonArray ?: return false
            val ids = mutableSetOf<String?>()
            return rows.size <= max && rows.all { item ->
                item is JsonObject && item["at"].at() && item["id"].matches(hex) &&
                    ids.add(item["id"].text()) && check(item)
            }
        }
        return records.keys == setOf("books", "sessions", "mocks") &&
            valid("books", if (practice) 32 else 0, ::book) &&
            valid("sessions", if (practice) 1024 else 0, ::session) &&
            valid("mocks", if (practice) 0 else 128, ::mock)
    }

    private fun book(b: JsonObject): Boolean {
        val total = b["total"].number() ?: return false
        return b.fields(setOf("id", "at", "skill", "title", "unit", "current", "total", "deadline", "link"), "archived") &&
            b["skill"].text() in skills && b["title"].text()?.let { it.isNotBlank() && it.length <= 100 } == true &&
            b["unit"].number() in 0L..2 && total in 1..9999 && b["current"].number() in 1L..total + 1 &&
            day(b["deadline"].text()) && ("archived" !in b || b["archived"].bool()) &&
            b["link"].text()?.let(::safeLink) == true
    }

    // Match the web URL check without fetching or resolving anything. Paths can contain spaces,
    // non-ASCII text and '@'. Only the authority determines credentials.
    private fun safeLink(value: String): Boolean {
        if (value.isEmpty()) return true
        if (value.length > 1024) return false
        val url = value.trim { it <= ' ' }.filterNot { it == '\t' || it == '\r' || it == '\n' }
        if (url.substringBefore(':').lowercase() !in setOf("http", "https")) return false
        val authority = url.substringAfter(':', "").trimStart('/', '\\').takeWhile { it !in "/\\?#" }
        val server = if (authority.startsWith(":@")) authority.drop(2) else authority.removePrefix("@")
        if (server.isEmpty() || '@' in server) return false
        return runCatching {
            val host = if (server.endsWith(']')) server else server.substringBeforeLast(':')
            val port = server.removePrefix(host).removePrefix(":")
            if (port.isNotEmpty() && (port.any { it !in '0'..'9' } || port.toIntOrNull() !in 0..65535)) return false
            if (host.startsWith('[')) return '%' !in host && URI("http://$host").host != null
            val decoded = URLDecoder.decode(host.replace("+", "%2B"), "UTF-8")
            decoded.isNotBlank() && decoded.none { it <= ' ' || it in "#%/:<>?@[\\]^|\u007f\ufffd" } &&
                validDomain(decoded.split('.', '。', '．', '｡').joinToString(".") { label ->
                    // URL hosts need not meet DNS label length limits. Preserve empty labels.
                    if (label.all { it.code < 128 }) label else IDN.toASCII(label, IDN.ALLOW_UNASSIGNED)
                })
        }.getOrDefault(false)
    }

    // A numeric last label invokes the web URL parser's IPv4 rules, including short addresses.
    private fun validDomain(domain: String): Boolean {
        if (domain.isEmpty() || domain.any { it <= ' ' || it in "#%/:<>?@[\\]^|\u007f" }) return false
        val parts = domain.removeSuffix(".").split('.')
        fun number(label: String): Long? = when {
            label.startsWith("0x", ignoreCase = true) -> label.drop(2).ifEmpty { "0" }.toLongOrNull(16)
            label.startsWith('0') -> label.toLongOrNull(8)
            else -> label.toLongOrNull()
        }
        val last = parts.last()
        val hexNumber = last.startsWith("0x", ignoreCase = true) && last.drop(2).all { it.digitToIntOrNull(16) != null }
        if (last.isEmpty() || last.any { it !in '0'..'9' } && !hexNumber) return true
        if (parts.size > 4) return false
        return parts.indices.all { i ->
            val limit = if (i == parts.lastIndex) 1L shl (8 * (4 - i)) else 256L
            parts[i].firstOrNull() in '0'..'9' && number(parts[i]) in 0L until limit
        }
    }

    private fun pair(o: JsonObject): Boolean {
        val total = o["total"].number() ?: return false
        return total in 1..999 && o["correct"].number() in 0L..total
    }

    private fun session(s: JsonObject): Boolean {
        val reasons = s["reasons"] as? JsonArray ?: return false
        return s.fields(setOf("id", "at", "day", "skill", "minutes", "reasons"), "book", "correct", "total") &&
            day(s["day"].text()) && s["skill"].text() in skills && s["minutes"].number() in 1L..1440 &&
            ("book" !in s || s["book"].matches(hex)) && ("correct" !in s && "total" !in s || pair(s)) &&
            reasons.size <= 2 && reasons.all { it.number() in 0L..4 }
    }

    private fun mock(m: JsonObject): Boolean {
        val level = m["level"].text()
        val sections = m["sections"] as? JsonArray ?: return false
        val count = if (level == "N4" || level == "N5") 2 else 3
        return m.fields(setOf("id", "at", "day", "level", "timed", "retake", "sections"), "readingOnTime") &&
            day(m["day"].text()) && level in levels && m["timed"].bool() && m["retake"].bool() &&
            ("readingOnTime" !in m || m["readingOnTime"].bool()) && sections.size == count &&
            sections.indices.all { i ->
                val section = sections[i] as? JsonObject ?: return@all false
                val max = if (count == 2 && i == 0) 120 else 60
                section.fields(setOf("correct", "total"), "score") && pair(section) &&
                    ("score" !in section || section["score"].number() in 0L..max.toLong())
            }
    }
}
