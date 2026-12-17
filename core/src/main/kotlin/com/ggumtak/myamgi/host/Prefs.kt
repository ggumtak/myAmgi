package com.ggumtak.myamgi.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** UI preferences: one JSON object in a file, merged on `set`, written atomically. */
class Prefs(private val file: File) {
    @Volatile
    private var cache: JsonObject? = null

    fun all(): JsonObject {
        cache?.let { return it }
        return synchronized(this) {
            cache?.let { return it }
            val loaded = readExisting()
            cache = loaded
            loaded
        }
    }

    private fun damaged(): Nothing = throw HostError(409,
        "저장된 설정을 읽을 수 없습니다. 원본을 보존했어요. 기록을 확인한 뒤 다시 시도해 주세요.", "prefs-damaged")

    private fun readExisting(): JsonObject =
        if (!file.exists()) JsonObject(emptyMap()) else readJsonObjectFile(file) ?: damaged()

    /** Merges [changes] into the stored object; a JSON `null` value removes the key. */
    @Synchronized
    fun set(changes: JsonObject): JsonObject {
        val existing = all()
        val merged = LinkedHashMap(existing)
        for ((k, v) in changes) {
            if (v is JsonNull) merged.remove(k) else merged[k] = v
        }
        val obj = JsonObject(merged)
        if (obj == existing) return existing
        // Do not overwrite an externally damaged or replaced file even with a warm cache.
        if (readExisting() != existing) damaged()
        writeFileAtomically(file, Json.encodeToString(JsonElement.serializer(), obj).toByteArray(Charsets.UTF_8))
        cache = obj
        return obj
    }

    /** A failed offline transfer may have atomically restored the file outside this instance. */
    @Synchronized
    internal fun invalidate() {
        cache = null
    }

    fun int(key: String, default: Int): Int =
        runCatching { all()[key]?.jsonPrimitive?.intOrNull }.getOrNull() ?: default

    fun bool(key: String, default: Boolean): Boolean =
        runCatching { all()[key]?.jsonPrimitive?.booleanOrNull }.getOrNull() ?: default
}

internal fun readJsonObjectFile(file: File): JsonObject? {
    if (!file.isFile) return null
    return runCatching {
        Json.parseToJsonElement(file.readBytes().decodeToString(throwOnInvalidSequence = true)).jsonObject
    }.getOrNull()
}

/** Writes to a sibling temp file and renames it over [target], so readers never see a partial file. */
internal fun writeFileAtomically(target: File, bytes: ByteArray) {
    target.parentFile?.mkdirs()
    val tmp = File(target.parentFile, ".${target.name}.tmp")
    tmp.outputStream().use { out ->
        out.write(bytes)
        out.fd.sync()
    }
    try {
        java.nio.file.Files.move(
            tmp.toPath(), target.toPath(),
            java.nio.file.StandardCopyOption.REPLACE_EXISTING,
            java.nio.file.StandardCopyOption.ATOMIC_MOVE
        )
    } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
        java.nio.file.Files.move(tmp.toPath(), target.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING)
    }
}
