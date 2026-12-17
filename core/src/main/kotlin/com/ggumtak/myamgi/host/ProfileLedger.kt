package com.ggumtak.myamgi.host

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.math.BigInteger

/**
 * Portable protocol, shared by both shells. No names, prices, rewards or catalogue here.
 * Reject non-canonical input before parsing integers. The transfer header is limited to 1 MiB.
 */
internal object ProfileLedger {
    const val KEY = "room.ledger"
    const val HISTORY = "room.history"
    private val unsigned = Regex("0|[1-9][0-9]*")
    private val id = Regex("[0-9a-f]{32}")
    private val fields = setOf(
        "v", "rev", "tx", "open", "prior", "bal", "gross", "spent", "ink", "anchor", "work", "at",
        "origin", "welcome", "fence", "last", "stamp", "phase", "exp", "duty", "used", "all", "over",
        "order", "levels", "tools", "grade", "part", "tap", "pin", "options", "notice"
    )
    private val safeCount = BigInteger("9007199254740991")
    val unit = BigInteger("64152000000000000000")
    private val area = BigInteger("58320000000000")
    private fun JsonElement?.text() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonElement?.uint(digits: Int = 8192): BigInteger {
        val raw = text() ?: error("missing decimal string")
        require(raw.length in 1..digits && unsigned.matches(raw))
        return raw.toBigInteger()
    }

    // Counts crossing the JS/host boundary have a different representation from the wallet.
    private fun JsonElement?.countValue() = uint(16).also { require(it <= safeCount) }

    private fun JsonElement?.index(range: IntRange): Int {
        require(this is JsonPrimitive && !isString)
        val n = content.toInt()
        require(n in range && n.toString() == content)
        return n
    }

    private fun JsonElement?.flag() = this == JsonPrimitive(false) || this == JsonPrimitive(true)
    private fun JsonElement?.nonce() = text()?.matches(id) == true
    private fun JsonElement?.tuple(size: IntRange) = (this as JsonArray).also { require(it.size in size) }
    private fun JsonElement?.tuple(n: Int) = tuple(n..n)
    private fun JsonElement?.vector(n: Int) = tuple(n).map { it.uint() }

    fun validHistory(value: JsonElement): Boolean = runCatching {
        require(value is JsonObject && value.keys == setOf("token", "base", "credit"))
        require(value["token"].nonce())
        if (value["base"] != JsonNull) value["base"].countValue()
        value["credit"].countValue()
        true
    }.getOrDefault(false)

    fun valid(value: JsonElement): Boolean = runCatching {
        require(value is JsonObject && value.keys == fields)
        val v = value
        require(v["v"] == JsonPrimitive(2) && v["rev"].uint().signum() > 0 && v["tx"].nonce())
        require(v["fence"] == JsonNull || v["fence"].nonce())
        require(v["notice"].flag())
        val work = v["work"].countValue()
        val anchor = v["anchor"].uint()
        require(v["origin"].uint() <= anchor && anchor <= work)
        v["at"].countValue()
        val gross = v["gross"].uint()
        val prior = v["prior"].uint()
        val opening = v["open"].uint()
        val spent = v["spent"].uint()
        require(prior <= gross)
        require(v["bal"].uint() + spent * unit == opening * unit + gross - prior)
        val last = v["last"] as JsonObject
        require(last.keys == setOf("work", "gross", "spent"))
        require(last["work"].uint() <= work && last["gross"].uint() <= gross && last["spent"].uint() <= spent)
        val stamp = v["stamp"].tuple(4)
        require(stamp[0].nonce() && stamp[1].nonce())
        stamp[2].countValue()
        stamp[3].countValue()
        val phase = v["phase"].index(0..899999)
        val remaining = v["exp"].vector(73).mapIndexed { i, n ->
            n * BigInteger.valueOf(900000L * (i + 1) - phase)
        }.fold(BigInteger.ZERO, BigInteger::add)
        val issued = work - anchor + v["welcome"].countValue()
        val used = v["used"].uint()
        val ink = v["ink"].uint()
        require(used + remaining == issued * area)
        require(ink.signum() == 0 || remaining.signum() > 0)
        require((used.signum() == 0) == (v["duty"].uint().signum() == 0))
        v["grade"].uint()
        v["part"].index(0..6)
        val totals = v["all"].tuple(30).map { it.countValue() }
        val order = v["order"].tuple(0..30).map { it.index(0..29) }
        require(order.distinct() == order && order.sorted() == totals.indices.filter { totals[it].signum() > 0 })
        val levels = v["levels"].vector(order.size)
        require(levels.indices.all { it < 2 || levels[it].signum() == 0 || levels[it - 2].signum() > 0 })
        v["tools"].vector(4)
        val overflow = v["over"].tuple(0..31).map {
            val pair = it.tuple(2)
            val i = pair[0].index(0..30)
            require(pair[1].countValue() > BigInteger.valueOf(if (i == 30) 9999999 else 999999))
            i
        }
        require(overflow == overflow.distinct().sorted())
        val tap = v["tap"].tuple(4)
        val taps = tap[0].uint()
        val cooldown = tap[1].index(0..500)
        val multiple = tap[2].index(1..5)
        require(multiple in setOf(1, 3, 5) && (multiple == 1) == (tap[3].index(0..8000) == 0))
        require(multiple == 1 || ink.signum() > 0)
        require(taps.signum() > 0 || (cooldown == 0 && multiple == 1))
        require(issued.signum() > 0 || (gross == prior && taps.signum() == 0))
        if (v["pin"] != JsonNull) {
            val pin = v["pin"].tuple(3)
            pin[1].index(when (pin[0].text()) {
                "A" -> order.indices
                "T" -> 0..3
                "P" -> 0..8
                "B", "M" -> 0..0
                else -> error("invalid target")
            })
            require(pin[2].uint().signum() > 0)
        }
        val options = v["options"].tuple(3)
        require(options[0].flag() && options[1].flag() && options[2].text() in setOf("auto", "3d", "flat"))
        true
    }.getOrDefault(false)

    /** Structural append checks only. Prices and production are owned by the compatible UI. */
    fun advances(before: JsonObject, after: JsonObject, reconciled: Boolean, observed: Long?): Boolean = runCatching {
        val old = before[KEY] as? JsonObject
        val wallet = before["room.wallet"] as? JsonObject
        val history = before[HISTORY] as? JsonObject
        val next = after.getValue(KEY) as JsonObject
        val at = next["at"].countValue()
        val work = next["work"].countValue()
        val priorWork = old?.get("work")?.countValue() ?: next["anchor"].countValue()
        val fenced = old == null && before.str("room.goal")?.startsWith("b") == true
        val base = history?.get("base")?.countValue() ?: old?.get("at")?.countValue()
            ?: if (fenced || wallet == null) at else BigInteger.valueOf(wallet.long("at")!!)
        val carry = history?.get("credit")?.countValue() ?: BigInteger.ZERO
        require(at >= base && work - priorWork == carry + at - base)
        if (!reconciled) require(old != null && at == base && work == priorWork)
        if (observed != null && at > base) require(at <= BigInteger.valueOf(observed))
        if (old == null) {
            val welcome = next["welcome"].countValue()
            if (history != null || fenced || (wallet == null && "friends.day" !in before && "friends.album" !in before))
                require(welcome.signum() == 0)
            if (welcome.signum() > 0) {
                require(welcome <= base)
                if (observed != null) require(welcome + work - priorWork <= BigInteger.valueOf(observed))
            }
        } else {
            for (key in listOf("anchor", "open", "prior", "origin", "welcome")) require(old[key] == next[key])
            for (key in listOf("work", "spent", "gross", "used", "duty", "grade")) require(old[key].uint() <= next[key].uint())
            if (old["grade"] == next["grade"]) require(old["part"].index(0..6) <= next["part"].index(0..6))
            val prior = old["last"] as JsonObject
            val receipt = next["last"] as JsonObject
            for (key in prior.keys) require(prior[key].uint() <= receipt[key].uint())
            require(old["stamp"].tuple(4)[3].countValue() <= next["stamp"].tuple(4)[3].countValue())
            require(old["tap"].tuple(4)[0].uint() <= next["tap"].tuple(4)[0].uint())
            for (key in listOf("order", "all", "levels", "tools")) {
                val a = old[key] as JsonArray
                val b = next[key] as JsonArray
                require(b.size >= a.size)
                if (key == "order") require(a == b.take(a.size))
                else require(a.indices.all { a[it].uint() <= b[it].uint() })
            }
            if (work == priorWork) require(old["all"] == next["all"])
            require(old["notice"] == JsonPrimitive(true) || old["notice"] == next["notice"])
        }
        if ("room.start" in before) require(before["room.start"] == after["room.start"])
        require(before.str("room.day").orEmpty() <= after.str("room.day").orEmpty())
        require((before.long("friends.hatched") ?: 0L) <= (after.long("friends.hatched") ?: 0L))
        for (key in listOf("room.owned", "friends.draws")) {
            val items = before[key] as? JsonObject ?: continue
            val kept = after[key] as? JsonObject
            for (id in items.keys) require((kept?.long(id) ?: 0L) >= items.long(id)!!)
        }
        true
    }.getOrDefault(false)

    fun checkGroup(all: JsonObject) {
        if (KEY !in all && all.str("room.goal") != "v2") return
        if (all.str("room.goal") != "v2" || KEY !in all || "room.wallet" in all ||
            "room.start" !in all || "room.day" !in all || "friends.hatched" !in all ||
            all.str("room.start").orEmpty() > all.str("room.day").orEmpty()
        ) throw HostError.badRequest("저장된 기록이 완전하지 않습니다. 원본을 확인해 주세요.", "incomplete-profile")
    }

    fun protectedKey(key: String) = key.startsWith("room.") || key.startsWith("friends.")
}
