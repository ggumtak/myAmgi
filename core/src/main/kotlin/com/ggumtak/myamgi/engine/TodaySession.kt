package com.ggumtak.myamgi.engine

import com.google.protobuf.CodedOutputStream
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import net.ankiweb.rsdroid.NativeMethods
import java.io.ByteArrayOutputStream

/** The display belongs to a session that is over. The caller begins again and shows the card anew. */
class TodayStale : RuntimeException("today-stale")

/**
 * One "Today" session of the patched engine: every due review comes before the new cards, whatever
 * the deck preset says. [day] is the end of the learning day (`next_day_at`) the session began in.
 */
internal data class TodaySession(val open: Long, val id: Long, val day: Long)

/**
 * Wire format of the engine patch (tools/backend/patches). The fields are written by number, so the
 * same code compiles against the public engine, which has neither them nor the marker function.
 */
internal object TodayWire {
    private const val MODE = 1001
    private const val SESSION = 1002
    private const val TODAY = 1
    private const val END = 2

    /** All three markers, because early patched builds had the native function without sessions. */
    fun supported(): Boolean = runCatching {
        Class.forName("anki.scheduler.CardAnswer").getMethod("getMyamgiSessionV1")
        Class.forName("anki.backend.GeneratedBackend").getMethod("getQueuedCards",
            Int::class.java, Boolean::class.java, Int::class.java, Long::class.java)
        NativeMethods::class.java.getMethod("todayReviewsFirstV1").invoke(NativeMethods) == 1
    }.getOrDefault(false)

    fun queue(request: ByteArray, session: Long) = append(request, MODE to TODAY.toLong(), SESSION to session)
    fun end(session: Long) = append(ByteArray(0), MODE to END.toLong(), SESSION to session)
    fun answer(answer: ByteArray, session: Long) = append(answer, SESSION to session)

    // The last value of a repeated scalar wins, so a request cannot bring its own session.
    private fun append(message: ByteArray, vararg fields: Pair<Int, Long>): ByteArray {
        val bytes = ByteArrayOutputStream(message.size + 24)
        bytes.write(message)
        val out = CodedOutputStream.newInstance(bytes)
        for ((number, value) in fields) out.writeUInt64(number, value)
        out.flush()
        return bytes.toByteArray()
    }
}

/**
 * The backend's own rule for a card's custom data. It checks inside the transaction, where a refusal
 * also drops the undo history, so a Today answer is checked here first. Anything this lets through
 * by mistake is still refused there.
 */
internal fun validCustomData(text: String): Boolean {
    if (text.isEmpty() || text == "{}") return true
    if (text.toByteArray().size > 100) return false
    val data = runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return false
    return data.keys.all { it.toByteArray().size <= 8 } && data.values.all(::strictJson)
}

private val literal = Regex("true|false|null|-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")

/** kotlinx reads any unquoted word as a value. */
private fun strictJson(value: JsonElement): Boolean = when (value) {
    is JsonObject -> value.values.all(::strictJson)
    is JsonArray -> value.all(::strictJson)
    is JsonPrimitive -> value.isString || literal.matches(value.content)
}
