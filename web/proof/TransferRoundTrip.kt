package com.ggumtak.myamgi.host

import java.io.File
import kotlinx.serialization.json.*

/** 브라우저가 보낸 합성 기록을 실제 이전 필터와 교체 규칙에 통과시킨다. */
fun main(args: Array<String>) {
    val profiles = Json.parseToJsonElement(File(args.single()).readText()).jsonArray
    check(profiles.isNotEmpty())
    var previous = buildJsonObject { put("room.friends", buildJsonArray { add("토끼") }) }
    for (record in profiles) {
        val state = record.jsonObject
        check(("room.wallet" in state) xor ("room.ledger" in state))
        val saved = TransferPreferences.portable(state)
        check(saved == state)
        val decoded = Json.parseToJsonElement(saved.toString()).jsonObject
        val incoming = TransferPreferences.validate(decoded)
        val changes = TransferPreferences.changes(previous, incoming)
        previous = JsonObject((previous + changes).filterValues { it != JsonNull })
        check(previous == state)
    }
    val invalid = JsonObject(previous + ("room.goal" to JsonPrimitive("!")))
    check(runCatching { TransferPreferences.validate(invalid) }.exceptionOrNull() is HostError)
    println("설정 이전 왕복 확인 완료 (${profiles.size}건)")
}
