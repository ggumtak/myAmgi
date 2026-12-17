package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import com.ggumtak.myamgi.engine.MediaFingerprint
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.util.UUID

/** One validated preview per host. Nothing in this class runs until an explicit transfer request. */
internal class OfflineTransfer(private val host: HostApi, private val space: TransferSpace = TransferSpace()) {
    private val work = File(host.dataDir, ".transfer-work")
    private val stage = File(work, "incoming")
    private val prefs = host.prefs
    private val backups = host.backups
    private data class Preview(val id: String, val settings: JsonObject, val stamp: Stamp)
    private data class Stamp(
        val staged: TransferSpace.Footprint, val stageTime: Long, val mediaTime: Long,
        val collection: String, val media: MediaFingerprint?, val settings: JsonObject
    )
    private var pending: Preview? = null

    // Stable across reads; invalidate a preview if the destination was edited while it was open.
    private fun stamp(): Stamp = AnkiEngine.withBackend { backend ->
        val db = File(stage, "collection.anki2")
        val media = File(stage, "collection.media")
        if (!Files.isRegularFile(db.toPath(), NOFOLLOW_LINKS) || db.length() == 0L ||
            !Files.isDirectory(media.toPath(), NOFOLLOW_LINKS)) {
            throw HostError(409, "임시 파일이 사라졌습니다. 다시 선택해 주세요.", "stage-missing")
        }
        Stamp(
            space.measure(stage), db.lastModified(), media.lastModified(),
            backend.fullQuery("SELECT mod, scm, usn FROM col").toString(),
            AnkiEngine.mediaFingerprint(),
            TransferPreferences.portable(prefs.all())
        )
    }

    private fun clear() {
        pending = null
        work.deleteRecursively()
    }

    fun cancel(id: String): JsonObject {
        if (pending?.id == id) clear()
        return jsonOf("ok" to true)
    }

    fun preview(args: JsonObject): JsonObject {
        clear()
        val uploaded = args.str("path")
        val source = if (uploaded != null) {
            val file = host.hostTempFile(uploaded)
            if (args.size != 1 || file.parentFile != host.uploadDir.canonicalFile ||
                !file.name.startsWith("upload-") || Files.isSymbolicLink(File(uploaded).toPath())) {
                throw HostError.badRequest("파일 선택기에서 이전 파일을 선택해 주세요.")
            }
            file
        } else {
            val name = args.requireStr("backup")
            if (args.size != 1 || backups.transferBackups().none { it.name == name }) {
                throw HostError.badRequest("안전 백업을 찾을 수 없습니다.")
            }
            File(backups.transfers, name)
        }
        try {
            check(work.mkdir())
            val pkg = File(work, "incoming.colpkg")
            val header = TransferArchive.read(source, pkg, space)
            if (uploaded != null) host.discardUpload(uploaded)
            // Leave headroom for per-file allocation, the media index and SQLite sidecars.
            space.requireFree(work, header.expanded + header.media * 8192L)
            val result = AnkiEngine.stageTransfer(pkg, stage)
            check(pkg.delete())
            val entry = Preview(UUID.randomUUID().toString(), header.settings, stamp())
            check(entry.stamp.staged.media == header.media)
            space.requireFree(work)
            pending = entry
            return jsonOf(
                "id" to entry.id, "format" to "myAmgi", "version" to TransferArchive.VERSION,
                "created" to header.created, "flavor" to header.flavor, "decks" to result.decks,
                "cards" to result.cards, "notes" to result.notes, "media" to entry.stamp.staged.media,
                "fsrs" to result.fsrs, "settings" to entry.settings.size,
                "hasAlbum" to ("friends.album" in entry.settings || entry.settings.long("friends.opened")?.let { it > 0 } == true)
            )
        } catch (e: HostError) {
            throw e
        } catch (e: Exception) {
            throw HostError(400, "이전 파일을 열 수 없습니다. 파일과 저장 공간을 확인해 주세요.", "transfer-read", e)
        } finally {
            if (uploaded != null) host.discardUpload(uploaded)
            if (pending == null) clear()
        }
    }

    private fun writePackage(target: File) {
        val pkg = File(work, "snapshot.colpkg")
        try {
            val original = space.measure(AnkiEngine.getCollectionDir())
            // Budget native export first, then the exact size of the second (wrapped) copy.
            space.requireFree(work, original.bytes + original.bytes / 100 + original.media * 1024L)
            host.writeCollection(pkg, withMedia = true, legacy = false)
            val count = TransferArchive.write(
                target, pkg, host.platform.info().flavor, TransferPreferences.portable(prefs.all()), space
            )
            if (count != original.media) {
                target.delete()
                throw HostError.badRequest("미디어 수가 달라 이전을 중단했습니다. 미디어를 확인해 주세요.")
            }
        } finally {
            pkg.delete()
        }
    }

    private fun <T> exclusive(block: () -> T): T = AnkiEngine.transferExclusive {
        if (host.sync.status().let { it.bool("running", false) || it.bool("mediaRunning", false) } ||
            AnkiEngine.mediaSyncStatusOrThrow()?.active == true) {
            throw HostError(409, "동기화가 끝난 뒤 다시 시도해 주세요.", "sync-active")
        }
        synchronized(prefs) {
            if (File(host.dataDir, "prefs.json").let { it.exists() && readJsonObjectFile(it) == null }) {
                throw HostError.badRequest("기존 설정을 읽을 수 없어 이전을 중단했습니다.")
            }
            block()
        }
    }

    fun export(target: File) {
        clear()
        try {
            check(work.mkdir())
            exclusive { writePackage(target) }
        } finally {
            clear()
        }
    }

    // Moving the entire database directory is safe only when it contains Anki's own files.
    private fun checkDestination() {
        val database = Regex("""collection\.(anki2|media\.db)(-wal|-shm|-journal)?""")
        Files.newDirectoryStream(AnkiEngine.getCollectionDir().toPath()).use { paths ->
            for (path in paths) {
                val name = path.fileName.toString()
                if (name == "collection.media" && Files.isDirectory(path, NOFOLLOW_LINKS)) continue
                if (database.matches(name) && Files.isRegularFile(path, NOFOLLOW_LINKS)) continue
                throw HostError.badRequest("컬렉션 폴더에 백업할 수 없는 파일이 있어 교체를 중단했습니다.")
            }
        }
    }

    fun apply(args: JsonObject): JsonObject {
        val entry = pending
        if (entry == null || args.str("id") != entry.id || args["replace"] != JsonPrimitive(true)) {
            throw HostError(409, "이전 파일을 다시 확인하고 교체에 동의해 주세요.", "confirmation-required")
        }
        pending = null // A confirmed attempt consumes this snapshot, even if the backup fails.
        try {
            return exclusive {
                if (stamp() != entry.stamp) {
                    throw HostError(409, "미리보기 후 이 기기의 데이터가 바뀌었습니다. 다시 확인해 주세요.", "transfer-changed")
                }
                checkDestination()
                val changes = TransferPreferences.changes(prefs.all(), entry.settings)
                val swap = TransferSwap(host.dataDir, AnkiEngine.getCollectionDir())
                swap.checkReady()
                val safety = backups.beforeTransfer(work, ::writePackage)
                space.requireFree(work)
                AnkiEngine.closeForTransfer()
                try {
                    swap.install(stage, File(work, "retired")) {
                        AnkiEngine.ensureOpen()
                        prefs.set(host.profile.transferPatch(entry.settings, changes))
                        host.sync.invalidateMediaCache()
                    }
                } catch (t: Throwable) {
                    try {
                        AnkiEngine.closeForTransfer()
                        swap.rollback()
                        prefs.invalidate()
                        AnkiEngine.ensureOpen()
                    } catch (recovery: Throwable) {
                        // Never let a later RPC create a blank database in place of a pending original.
                        AnkiEngine.suspendForRecovery()
                        recovery.addSuppressed(t)
                        throw HostError(500, "복구를 마치지 못했습니다. 공간을 확보한 뒤 앱을 다시 열어 주세요.",
                            "transfer-recovery-required", recovery)
                    }
                    throw HostError(500, "교체할 수 없어 기존 데이터로 되돌렸습니다.", "transfer-rollback", t)
                }
                jsonOf("ok" to true, "safetyBackup" to safety.name)
            }
        } finally {
            clear()
        }
    }
}
