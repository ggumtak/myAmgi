package com.ggumtak.myamgi.host

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class TransferArchiveTest {
    @get:Rule val tmp = TemporaryFolder()

    private val transfer get() = File(tmp.root, "transfer.myamgi")
    private val staged get() = File(tmp.root, "staged.colpkg")

    /** Only ZIP structure and Zstandard framing matter here. Engine tests use real .colpkg exports. */
    private fun fixture(vararg media: String, stored: Boolean = true): File {
        val pkg = tmp.newFile()
        val zstd = byteArrayOf(0x28, 0xb5.toByte(), 0x2f, 0xfd.toByte(), 0x20, 0, 1, 0, 0)
        // Normal 132,000-byte zero-filled sample, compressed as a streaming Zstandard frame.
        val sample = "28b52ffd00405400001000000100fbff39c002031d0000"
            .chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        ZipOutputStream(pkg.outputStream()).use { zip ->
            fun add(name: String, bytes: ByteArray) {
                zip.putNextEntry(ZipEntry(name).apply {
                    if (stored) {
                        method = ZipEntry.STORED
                        size = bytes.size.toLong()
                        crc = CRC32().also { it.update(bytes) }.value
                    }
                })
                zip.write(bytes)
                zip.closeEntry()
            }
            add("meta", byteArrayOf(8, 3))
            add("collection.anki21b", zstd)
            add("collection.anki2", "SQLite format 3\u0000".toByteArray())
            for (name in media) add(name, sample)
            add("media", zstd)
        }
        return pkg
    }

    @Test fun legacyAndHeaderLimit() {
        val pkg = fixture()
        val legacy = jsonOf("theme" to "eink")
        TransferArchive.write(transfer, pkg, "pro", legacy)
        assertEquals(legacy, TransferArchive.read(transfer, staged).settings)
        assertTrue(transfer.delete() && staged.delete())
        TransferArchive.write(transfer, pkg, "pro", jlptFixture())
        assertEquals(jlptFixture(), TransferArchive.read(transfer, staged).settings)
        assertTrue(transfer.delete() && staged.delete())

        // Legal individual records, over the combined UTF-8 budget.
        val log = (1L..20000L).associate { java.time.LocalDate.ofEpochDay(it).toString() to 1 }
        val awards = List(1024) { jsonOf("id" to "kanji.$it", "title" to "글".repeat(256)) }
        val large = jsonOf("jlpt.bookMinutes.v1" to log, "jlpt.milestones.v1" to awards)
        val overflow = assertThrows(HostError::class.java) { TransferArchive.write(transfer, pkg, "pro", large) }
        assertTrue(overflow.message.contains("1MB"))
        assertFalse(transfer.exists())
        fun header(settings: Any) = jsonOf("version" to 1, "created" to 1, "flavor" to "pro", "settings" to settings)
        rejected(wrap(pkg, header(large).toString()))
        rejected(wrap(pkg, header(jsonOf("jlpt.attempts.v1" to null)).toString()))
        val base = header(jsonOf()).toString()
        val exact = base.replace("pro", "x".repeat(1024 * 1024 - base.length + 3))
        transfer.writeBytes(wrap(pkg, exact))
        assertEquals(jsonOf(), TransferArchive.read(transfer, staged).settings)
    }

    @Test fun roundTripPreservesExactPackageAndPortableSettings() {
        val pkg = fixture("0", "1")
        val prefs = jsonOf(
            "study.strokeSpeed.42" to 2.7,
            "friends.album" to mapOf("여우" to listOf("2026-12-12"))
        )
        val before = System.currentTimeMillis()
        assertEquals(2, TransferArchive.write(transfer, pkg, "pro", prefs))
        val result = TransferArchive.read(transfer, staged)
        assertTrue(result.created in before..System.currentTimeMillis())
        assertEquals(2, result.media)
        assertEquals("pro", result.flavor)
        assertEquals(prefs, result.settings)
        assertArrayEquals(pkg.readBytes(), staged.readBytes())
    }

    private fun rejected(bytes: ByteArray) {
        transfer.writeBytes(bytes)
        assertThrows(HostError::class.java) { TransferArchive.read(transfer, staged) }
        assertFalse(staged.exists())
        assertFalse(tmp.root.listFiles()!!.any { it.name.endsWith(".part") })
    }

    @Test fun truncatedOrCorruptTransferDoesNotLeaveAPackage() {
        val pkg = fixture("0")
        TransferArchive.write(transfer, pkg, "pro", jsonOf())
        val valid = transfer.readBytes()
        rejected(pkg.readBytes())
        rejected(valid.copyOf(6))
        rejected(valid.copyOf(valid.size - 1))
        rejected(valid + byteArrayOf(0))
        rejected(valid.clone().apply { this[size / 2] = 1 })
        rejected(valid.clone().apply { this[lastIndex] = (last().toInt() xor 1).toByte() })
        rejected(valid.clone().apply { ByteBuffer.wrap(this).putInt(8, Int.MAX_VALUE) })
        for (size in listOf(0L, -1L, Long.MAX_VALUE)) {
            rejected(valid.clone().apply {
                val data = ByteBuffer.wrap(this)
                data.putLong(12 + data.getInt(8), size)
            })
        }
    }

    // Valid checksum, untrusted input. The checksum never grants permission to install settings.
    private fun wrap(pkg: File, header: String): ByteArray {
        val meta = header.toByteArray()
        val payload = ByteBuffer.allocate(20 + meta.size + pkg.length().toInt())
            .put("MYAMGI\r\n".toByteArray()).putInt(meta.size).put(meta)
            .putLong(pkg.length()).put(pkg.readBytes()).array()
        return payload + MessageDigest.getInstance("SHA-256").digest(payload)
    }

    @Test fun acceptsRetiredAndUnknownSenderLabelsInV1() {
        val pkg = fixture()
        val prefs = jsonOf("theme" to "eink", "study.twoButton" to true)
        for (label in listOf("comet", "unexpected")) {
            val header = jsonOf("version" to 1, "created" to 123, "flavor" to label, "settings" to prefs)
            transfer.writeBytes(wrap(pkg, header.toString()))
            val target = File(tmp.root, "$label.colpkg")
            val result = TransferArchive.read(transfer, target)
            assertEquals(label, result.flavor)
            assertEquals(prefs, result.settings)
            assertArrayEquals(pkg.readBytes(), target.readBytes())
        }
    }

    @Test fun rejectsUnknownFormatAndForbiddenOrAmbiguousMetadata() {
        val pkg = fixture()
        val header = jsonOf("version" to 1, "created" to 123, "flavor" to "pro", "settings" to jsonOf()).toString()
        for (invalid in listOf(
            header.replace("version\":1", "version\":2"),
            header.replace("123", "123,\"created\":321"),
            header.replace("pro", " "),
            header.replace("\"pro\"", "123"),
            header.replace("\"pro\"", "null"),
            header.replace("{}", """{"sync.token":"dummy"}"""),
            header.replace("{}", "[".repeat(4096) + "]".repeat(4096))
        )) rejected(wrap(pkg, invalid))
    }

    @Test fun rejectsDuplicateMediaIndexEvenWithValidChecksum() {
        // ZipOutputStream forbids duplicate names. Change the second media name in both records.
        val pkg = fixture("0", "1")
        val bytes = pkg.readBytes()
        val signature = byteArrayOf(0x50, 0x4b, 0x01, 0x02)
        val central = (bytes.size - 47 downTo 0).first {
            signature.indices.all { n -> bytes[it + n] == signature[n] } && bytes[it + 46] == '1'.code.toByte()
        }
        val local = ByteBuffer.wrap(bytes).order(java.nio.ByteOrder.LITTLE_ENDIAN).getInt(central + 42)
        bytes[central + 46] = '0'.code.toByte()
        bytes[local + 30] = '0'.code.toByte()
        pkg.writeBytes(bytes)
        val header = jsonOf("version" to 1, "created" to 123, "flavor" to "pro", "settings" to jsonOf())
        rejected(wrap(pkg, header.toString()))
    }

    @Test fun rejectsUnexpectedZipEntriesAndCompressionBeforeExtraction() {
        val header = jsonOf("version" to 1, "created" to 123, "flavor" to "pro", "settings" to jsonOf()).toString()
        for (pkg in listOf(fixture("../0"), fixture("1"), fixture("00"), fixture("0", stored = false))) {
            rejected(wrap(pkg, header))
            transfer.delete()
            assertThrows(HostError::class.java) { TransferArchive.write(transfer, pkg, "pro", jsonOf()) }
            assertFalse(transfer.exists())
        }
    }

    @Test fun neverOverwritesExistingDestinations() {
        val pkg = fixture()
        assertEquals(0, TransferArchive.write(transfer, pkg, "desktop", jsonOf()))
        val valid = transfer.readBytes()
        staged.writeText("keep")
        assertThrows(IOException::class.java) { TransferArchive.read(transfer, staged) }
        assertThrows(IOException::class.java) { TransferArchive.write(transfer, pkg, "pro", jsonOf()) }
        assertEquals("keep", staged.readText())
        assertArrayEquals(valid, transfer.readBytes())
        assertFalse(tmp.root.listFiles()!!.any { it.name.endsWith(".part") })
    }
}
