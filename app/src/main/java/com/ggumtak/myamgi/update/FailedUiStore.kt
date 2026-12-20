package com.ggumtak.myamgi.update

import com.ggumtak.myamgi.host.UiBundle
import kotlinx.serialization.json.*
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

data class UiIdentity(val version: String, val sha256: String, val flavor: String, val minBuild: Int) {
    init {
        require(version.matches(Regex("[0-9]+([.][0-9]+)*")) && version.length <= 128)
        require(sha256.matches(Regex("[0-9a-f]{64}")) && flavor == "pro" && minBuild >= 65)
    }

    fun json() = buildJsonObject {
        put("version", version)
        put("sha256", sha256)
        put("flavor", flavor)
        put("minBuild", minBuild)
    }
}

data class FailedUi(val schema: Int, val bundle: UiIdentity, val failedAtMs: Long) {
    init { require(schema == 1 && failedAtMs > 0) }

    fun json() = buildJsonObject {
        put("schema", schema)
        put("bundle", bundle.json())
        put("failedAtMs", failedAtMs)
    }
}

fun isBlocked(candidate: String, failed: FailedUi?): Boolean =
    failed != null && UiBundle.compareVersions(candidate, failed.bundle.version) <= 0

/** Only accessed inside OTA admission. A malformed file must never look like a missing one. */
internal class FailedUiStore(root: File) {
    private val failed = File(root, "ota.failed.v1")
    private val installed = File(root, "ota.installed.v1")

    private fun read(file: File): JsonObject? {
        if (Files.notExists(file.toPath())) return null
        require(file.length() in 1..4096L)
        return Json.parseToJsonElement(file.readText()).jsonObject
    }

    private fun identity(obj: JsonObject): UiIdentity = UiIdentity(
        obj.getValue("version").jsonPrimitive.content, obj.getValue("sha256").jsonPrimitive.content,
        obj.getValue("flavor").jsonPrimitive.content, obj.getValue("minBuild").jsonPrimitive.int
    ).also { require(it.json() == obj) }

    fun installed(): UiIdentity? = read(installed)?.let(::identity)

    fun failed(): FailedUi? = read(failed)?.let { obj ->
        FailedUi(obj.getValue("schema").jsonPrimitive.int, identity(obj.getValue("bundle").jsonObject),
            obj.getValue("failedAtMs").jsonPrimitive.long).also { require(it.json() == obj) }
    }

    private fun write(file: File, value: JsonObject) {
        val part = File(file.parentFile, file.name + ".tmp")
        FileOutputStream(part).use {
            it.write(value.toString().toByteArray())
            it.fd.sync()
        }
        check(read(part) == value)
        Files.move(part.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
        check(read(file) == value)
    }

    fun recordInstalled(id: UiIdentity) = write(installed, id.json())

    fun quarantine(id: UiIdentity, now: Long): FailedUi {
        val previous = failed()
        if (previous != null && isBlocked(id.version, previous)) return previous
        val next = FailedUi(1, id, now)
        write(failed, next.json())
        check(failed() == next)
        return next
    }
}
