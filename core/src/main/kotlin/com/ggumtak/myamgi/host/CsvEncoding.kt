package com.ggumtak.myamgi.host

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Pure-JVM charset normalizer for imported CSV/TSV/TXT files.
 *
 * Ensures Anki's Rust backend (which expects UTF-8) receives clean UTF-8 without BOM,
 * transparently converting Korean Excel CP949/EUC-KR and UTF-16 exports in-place.
 */
object CsvEncoding {
    private const val CHUNK_SIZE = 64 * 1024
    private val UTF8_BOM = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte())
    private val UTF16_LE_BOM = byteArrayOf(0xFF.toByte(), 0xFE.toByte())
    private val UTF16_BE_BOM = byteArrayOf(0xFE.toByte(), 0xFF.toByte())

    /**
     * Inspects [file], converts it in-place to UTF-8 (without BOM) if needed,
     * and returns the detected encoding name (`"UTF-8"`, `"UTF-16LE"`, `"UTF-16BE"`, or `"CP949"`).
     */
    fun ensureUtf8(file: File): String {
        val header = ByteArray(3)
        val headerLen = FileInputStream(file).use { input ->
            var total = 0
            while (total < header.size) {
                val n = input.read(header, total, header.size - total)
                if (n < 0) break
                total += n
            }
            total
        }
        if (headerLen == 0) return "UTF-8"

        // 1. UTF-8 BOM (EF BB BF)
        if (headerLen >= 3 &&
            header[0] == UTF8_BOM[0] &&
            header[1] == UTF8_BOM[1] &&
            header[2] == UTF8_BOM[2]
        ) {
            transcodeStreamAtomically(file, skipBytes = 3L, sourceCharset = Charsets.UTF_8)
            return "UTF-8"
        }

        // 2. UTF-16 LE BOM (FF FE)
        if (headerLen >= 2 &&
            header[0] == UTF16_LE_BOM[0] &&
            header[1] == UTF16_LE_BOM[1]
        ) {
            transcodeStreamAtomically(file, skipBytes = 2L, sourceCharset = Charsets.UTF_16LE)
            return "UTF-16LE"
        }

        // 3. UTF-16 BE BOM (FE FF)
        if (headerLen >= 2 &&
            header[0] == UTF16_BE_BOM[0] &&
            header[1] == UTF16_BE_BOM[1]
        ) {
            transcodeStreamAtomically(file, skipBytes = 2L, sourceCharset = Charsets.UTF_16BE)
            return "UTF-16BE"
        }

        // 4. Strict UTF-8 streaming check (no BOM present since EF BB BF was handled above)
        if (isValidStrict(file, Charsets.UTF_8)) {
            return "UTF-8"
        }

        // 5. Korean Excel / legacy fallback: CP949 (x-windows-949) -> EUC-KR
        val cp949 = firstSupportedCharset("x-windows-949", "MS949", "EUC-KR")
            ?: Charsets.ISO_8859_1
        transcodeStreamAtomically(file, skipBytes = 0L, sourceCharset = cp949)
        return if (cp949.name().equals("EUC-KR", ignoreCase = true)) "EUC-KR" else "CP949"
    }

    private fun firstSupportedCharset(vararg names: String): Charset? {
        for (name in names) {
            val cs = runCatching {
                if (Charset.isSupported(name)) Charset.forName(name) else null
            }.getOrNull()
            if (cs != null) return cs
        }
        return null
    }

    private fun isValidStrict(file: File, charset: Charset): Boolean {
        val decoder = charset.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        val inBuf = ByteBuffer.allocate(CHUNK_SIZE)
        val outBuf = CharBuffer.allocate(CHUNK_SIZE)
        FileInputStream(file).use { input ->
            val raw = inBuf.array()
            while (true) {
                val pos = inBuf.position()
                val read = input.read(raw, pos, raw.size - pos)
                val eof = read < 0
                if (read > 0) {
                    inBuf.position(pos + read)
                }
                inBuf.flip()
                while (true) {
                    outBuf.clear()
                    val res = decoder.decode(inBuf, outBuf, eof)
                    if (res.isError) return false
                    if (res.isUnderflow) break
                }
                if (eof) {
                    while (true) {
                        outBuf.clear()
                        val flushRes = decoder.flush(outBuf)
                        if (flushRes.isError) return false
                        if (flushRes.isUnderflow) break
                    }
                    return true
                }
                inBuf.compact()
            }
        }
    }

    private fun transcodeStreamAtomically(file: File, skipBytes: Long, sourceCharset: Charset) {
        val parent = file.parentFile
        parent?.mkdirs()
        val tmp = File(parent, ".${file.name}.tmp")
        var succeeded = false
        try {
            val decoder = sourceCharset.newDecoder()
                .onMalformedInput(CodingErrorAction.REPLACE)
                .onUnmappableCharacter(CodingErrorAction.REPLACE)
            FileInputStream(file).use { rawIn ->
                var toSkip = skipBytes
                while (toSkip > 0L) {
                    val skipped = rawIn.skip(toSkip)
                    if (skipped <= 0L) {
                        if (rawIn.read() < 0) break
                        toSkip--
                    } else {
                        toSkip -= skipped
                    }
                }
                InputStreamReader(rawIn, decoder).use { reader ->
                    FileOutputStream(tmp).use { rawOut ->
                        OutputStreamWriter(rawOut, Charsets.UTF_8).use { writer ->
                            val buf = CharArray(CHUNK_SIZE)
                            var firstChunk = true
                            while (true) {
                                val n = reader.read(buf)
                                if (n < 0) break
                                if (n == 0) continue
                                if (firstChunk) {
                                    firstChunk = false
                                    if (buf[0] == '\uFEFF') {
                                        if (n > 1) writer.write(buf, 1, n - 1)
                                        continue
                                    }
                                }
                                writer.write(buf, 0, n)
                            }
                            writer.flush()
                            rawOut.fd.sync()
                        }
                    }
                }
            }
            moveAtomically(tmp, file)
            succeeded = true
        } finally {
            if (!succeeded) runCatching { tmp.delete() }
        }
    }

    private fun moveAtomically(tmp: File, target: File) {
        try {
            Files.move(
                tmp.toPath(), target.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE
            )
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }
}
