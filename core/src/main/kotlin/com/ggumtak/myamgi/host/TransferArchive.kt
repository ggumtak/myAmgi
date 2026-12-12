package com.ggumtak.myamgi.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.io.File
import java.nio.file.Files
import java.security.DigestInputStream
import java.security.DigestOutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipException
import java.util.zip.ZipFile

/**
 * v1: magic, big-endian length (4), UTF-8 JSON, big-endian length (8), intact modern
 * Anki .colpkg with media, then SHA-256 of everything preceding it. No APK or host files.
 * The digest detects corruption, not authorship. Only import files from a trusted source.
 */
internal object TransferArchive {
    const val VERSION = 1
    private val magic = "MYAMGI\r\n".toByteArray()
    private const val MAX_HEADER = 1024 * 1024
    private const val DIGEST_SIZE = 32
    private const val BUFFER = 64 * 1024
    private val flavors = setOf("pro", "comet", "desktop")

    data class Header(val created: Long, val flavor: String, val settings: JsonObject, val media: Int)

    /** Returns the number of media entries the engine actually exported. */
    fun write(target: File, pkg: File, flavor: String, settings: JsonObject): Int {
        if (flavor !in flavors) invalid()
        val header = jsonOf(
            "version" to VERSION, "created" to System.currentTimeMillis(),
            "flavor" to flavor, "settings" to TransferPreferences.validate(settings)
        ).toString().toByteArray()
        if (header.size > MAX_HEADER) throw HostError.badRequest("이전할 앱 설정이 1MB를 초과합니다.")
        val count = inspectPackage(pkg)
        val size = pkg.length()
        newFile(target) { temp ->
            temp.outputStream().use { file ->
                val sha = MessageDigest.getInstance("SHA-256")
                val out = DataOutputStream(DigestOutputStream(file, sha))
                out.write(magic)
                out.writeInt(header.size)
                out.write(header)
                out.writeLong(size)
                if (pkg.inputStream().use { it.copyTo(out, BUFFER) } != size) invalid()
                file.write(sha.digest())
                file.fd.sync()
            }
        }
        return count
    }

    /** Only publishes [pkg] in the private staging directory after every check passes. */
    fun read(source: File, pkg: File): Header = try {
        val sha = MessageDigest.getInstance("SHA-256")
        val digest = DigestInputStream(source.inputStream().buffered(BUFFER), sha)
        DataInputStream(digest).use { input ->
            if (!ByteArray(magic.size).also(input::readFully).contentEquals(magic)) invalid()
            val length = input.readInt()
            if (length !in 1..MAX_HEADER) invalid()
            val header = parseHeader(ByteArray(length).also(input::readFully))
            val size = input.readLong()
            if (size <= 0 || size != source.length() - magic.size - 4 - length - 8 - DIGEST_SIZE) invalid()
            newFile(pkg) { temp ->
                temp.outputStream().use { out ->
                    val buffer = ByteArray(BUFFER)
                    var left = size
                    while (left > 0) {
                        val n = minOf(left, BUFFER.toLong()).toInt()
                        input.readFully(buffer, 0, n)
                        out.write(buffer, 0, n)
                        left -= n
                    }
                    digest.on(false)
                    val expected = ByteArray(DIGEST_SIZE).also(input::readFully)
                    if (input.read() != -1 || !MessageDigest.isEqual(expected, sha.digest())) invalid()
                    out.fd.sync()
                }
                header.copy(media = inspectPackage(temp))
            }
        }
    } catch (_: EOFException) {
        invalid()
    }

    private fun parseHeader(bytes: ByteArray): Header {
        val text = bytes.decodeToString()
        // Bound nesting before creating a JSON tree. A single bracket may itself be a key binding.
        var depth = 0
        var quoted = false
        var escaped = false
        for (c in text) {
            when {
                escaped -> escaped = false
                quoted && c == '\\' -> escaped = true
                c == '"' -> quoted = !quoted
                !quoted && (c == '[' || c == '{') -> if (++depth > 8) invalid()
                !quoted && (c == ']' || c == '}') -> if (--depth < 0) invalid()
            }
        }
        val obj = try {
            Json.parseToJsonElement(text) as? JsonObject ?: invalid()
        } catch (_: IllegalArgumentException) {
            invalid()
        }
        if (obj["version"] != JsonPrimitive(VERSION)) {
            throw HostError.badRequest("지원하지 않는 이전 파일 버전입니다.", "transfer-version")
        }
        // v1 is written by this app in compact JSON. Reject duplicate keys and malformed UTF-8.
        if (obj.size != 4 || !obj.toString().toByteArray().contentEquals(bytes)) invalid()
        val created = (obj["created"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull ?: invalid()
        val flavor = obj.str("flavor") ?: invalid()
        if (created !in 1..253402300799999L || flavor !in flavors) invalid()
        val settings = obj["settings"] as? JsonObject ?: invalid()
        return Header(created, flavor, TransferPreferences.validate(settings), 0)
    }

    /** Accept only the fixed entry sequence emitted by exportColpkg(legacy = false). */
    private fun inspectPackage(pkg: File): Int = try {
        ZipFile(pkg).use { zip ->
            val media = zip.size() - 4
            if (media < 0) invalid()
            val entries = zip.entries()
            val zstd = byteArrayOf(0x28, 0xb5.toByte(), 0x2f, 0xfd.toByte())
            val meta = byteArrayOf(8, 3)
            val sqlite = "SQLite format 3\u0000".toByteArray()
            for (i in 0 until zip.size()) {
                val entry = entries.nextElement()
                val name = when (i) {
                    0 -> "meta"
                    1 -> "collection.anki21b"
                    2 -> "collection.anki2"
                    media + 3 -> "media"
                    else -> (i - 3).toString()
                }
                if (entry.name != name || entry.method != ZipEntry.STORED || entry.size != entry.compressedSize) invalid()
                if (i == 0 && entry.size != meta.size.toLong()) invalid()
                val prefix = when (i) { 0 -> meta; 2 -> sqlite; else -> zstd }
                DataInputStream(zip.getInputStream(entry)).use { input ->
                    if (!ByteArray(prefix.size).also(input::readFully).contentEquals(prefix)) invalid()
                }
            }
            media
        }
    } catch (_: ZipException) {
        invalid()
    } catch (_: EOFException) {
        invalid()
    }

    private inline fun <T> newFile(target: File, write: (File) -> T): T {
        val temp = File.createTempFile(".transfer-", ".part", target.absoluteFile.parentFile)
        try {
            val result = write(temp)
            Files.move(temp.toPath(), target.toPath()) // No REPLACE_EXISTING.
            return result
        } finally {
            temp.delete()
        }
    }

    private fun invalid(): Nothing =
        throw HostError.badRequest("올바른 myAmgi 이전 파일이 아니거나 파일이 손상되었습니다.", "invalid-transfer")
}
