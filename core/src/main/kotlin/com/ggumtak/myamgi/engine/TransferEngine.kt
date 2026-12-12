package com.ggumtak.myamgi.engine

import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import net.ankiweb.rsdroid.Backend
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS

internal data class TransferSummary(
    val decks: Int,
    val cards: Int,
    val notes: Int,
    val media: Int,
    val fsrs: Boolean
)

/** A separate backend keeps the live collection, including its undo history, intact during preview. */
internal fun Backend.stageCollection(pkg: File, target: File): TransferSummary {
    val root = target.toPath()
    Files.createDirectories(root)
    require(Files.isDirectory(root, NOFOLLOW_LINKS) && Files.newDirectoryStream(root).use { !it.iterator().hasNext() }) {
        "비어 있는 임시 폴더가 필요합니다."
    }
    val db = File(target, "collection.anki2")
    val media = File(target, "collection.media")
    val mediaDb = File(target, "collection.media.db")
    Files.createDirectory(media.toPath())
    importCollectionPackage(db.absolutePath, pkg.absolutePath, media.absolutePath, mediaDb.absolutePath)

    // openCollection also creates new databases. Never mistake a missing import for an empty collection.
    require(Files.isRegularFile(db.toPath(), NOFOLLOW_LINKS) && db.length() > 0L) {
        "이전 파일에 컬렉션 데이터가 없습니다."
    }
    var mediaCount = 0
    Files.newDirectoryStream(media.toPath()).use { entries ->
        for (file in entries) {
            require(Files.isRegularFile(file, NOFOLLOW_LINKS)) { "지원하지 않는 미디어 경로입니다." }
            mediaCount++
        }
    }
    openCollection(db.absolutePath, media.absolutePath, mediaDb.absolutePath)
    try {
        // checkDatabase() can repair data. Preview only needs a read-only physical integrity check.
        val integrity = fullQuery("PRAGMA quick_check(1)").single().jsonArray.single().jsonPrimitive.content
        require(integrity == "ok") { "컬렉션 무결성 검사에 실패했습니다." }
        val counts = fullQuery(
            "SELECT (SELECT count(*) FROM decks), (SELECT count(*) FROM cards), (SELECT count(*) FROM notes)"
        ).single().jsonArray
        return TransferSummary(
            decks = counts[0].jsonPrimitive.int,
            cards = counts[1].jsonPrimitive.int,
            notes = counts[2].jsonPrimitive.int,
            media = mediaCount,
            fsrs = getDeckConfigsForUpdate(1L).fsrs
        )
    } finally {
        closeCollection(false)
    }
}
