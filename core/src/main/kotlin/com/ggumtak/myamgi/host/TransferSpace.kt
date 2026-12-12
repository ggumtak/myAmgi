package com.ggumtak.myamgi.host

import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.attribute.BasicFileAttributes

/** Only for manual .myamgi transfers. The engine's native import API has no output quota. */
internal class TransferSpace(
    private val archiveLimit: Long = 4L * 1024 * MIB,
    private val stageLimit: Long = 8L * 1024 * MIB,
    private val mediaLimit: Int = 50_000,
    private val usable: (File) -> Long = File::getUsableSpace
) {
    companion object {
        const val MIB = 1024L * 1024
        const val RESERVE = 64 * MIB
    }

    fun file(bytes: Long) {
        if (bytes !in 1..archiveLimit) throw HostError(413, "이전 파일은 4GiB까지 지원합니다.", "transfer-file-limit")
    }

    fun count(media: Int) {
        if (media > mediaLimit) throw HostError(413, "미디어는 5만 개까지 이전할 수 있습니다.", "transfer-media-limit")
    }

    fun expanded(bytes: Long) {
        if (bytes !in 0..stageLimit) throw HostError(413, "압축을 푼 예상 용량이나 실제 용량이 8GiB를 넘습니다.", "transfer-stage-limit")
    }

    fun requireFree(dir: File, needed: Long = 0) {
        if (needed < 0 || usable(dir) - RESERVE < needed) {
            throw HostError(507, "기기의 저장 공간이 부족합니다. 공간을 확보한 뒤 다시 시도해 주세요.", "transfer-space")
        }
    }

    data class Footprint(val bytes: Long, val media: Int, val mediaBytes: Long, val lastMediaChange: Long)

    /** Count the actual files including the media index, SQLite sidecars and all unreferenced media. */
    fun measure(root: File): Footprint {
        var bytes = 0L
        var media = 0
        var mediaBytes = 0L
        var lastChange = 0L
        fun scan(dir: File, inMedia: Boolean) {
            Files.newDirectoryStream(dir.toPath()).use { paths ->
                for (path in paths) {
                    val attr = Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS)
                    if (!inMedia && path.fileName.toString() == "collection.media" && attr.isDirectory) {
                        scan(path.toFile(), true)
                        continue
                    }
                    if (!attr.isRegularFile) throw HostError.badRequest("이전할 수 없는 폴더나 링크가 있습니다.")
                    bytes += attr.size()
                    expanded(bytes)
                    if (inMedia) {
                        count(++media)
                        mediaBytes += attr.size()
                        lastChange = maxOf(lastChange, attr.lastModifiedTime().toMillis())
                    }
                }
            }
        }
        scan(root, false)
        return Footprint(bytes, media, mediaBytes, lastChange)
    }
}
