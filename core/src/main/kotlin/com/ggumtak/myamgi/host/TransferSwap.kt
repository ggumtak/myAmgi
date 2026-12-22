package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/**
 * The sole commit point is renaming the pending directory after both the new collection and prefs
 * work. While it contains "previous", even a process death must roll BOTH back. The permanent,
 * user-visible safety package lives elsewhere. Keep the journal and collection on one filesystem.
 */
internal class TransferSwap(private val data: File, private val live: File) {
    private val journal = File(data, ".transfer-pending")
    private val previous = File(journal, "previous")
    private val savedPrefs = File(journal, "prefs.json")
    private val partial = File(journal, ".prefs.json.tmp")
    private val prefsFile = File(data, "prefs.json")
    private var ownsJournal = false

    // A failed stat must not be taken as proof that an original is absent.
    private fun absent(file: File) = Files.notExists(file.toPath(), NOFOLLOW_LINKS)

    fun checkReady() {
        if (!absent(journal)) {
            throw HostError(409, "이전 작업을 복구하려면 앱을 다시 열어 주세요.", "transfer-recovery-required")
        }
    }

    /** A failed mkdir must never claim or roll back an earlier transaction. */
    fun rollback() {
        if (ownsJournal) recover() else checkReady()
    }

    fun recover() {
        if (absent(journal)) return
        check(Files.isDirectory(journal.toPath(), NOFOLLOW_LINKS))
        Files.newDirectoryStream(journal.toPath()).use { entries ->
            for (path in entries) {
                when (path.toFile()) {
                    previous -> check(Files.isDirectory(path, NOFOLLOW_LINKS))
                    savedPrefs, partial -> check(Files.isRegularFile(path, NOFOLLOW_LINKS))
                    else -> error("알 수 없는 파일이 있어 이전 작업의 원본을 보존했습니다.")
                }
            }
        }
        if (!absent(previous)) {
            check(Files.isDirectory(previous.toPath(), NOFOLLOW_LINKS))
            check(Files.isRegularFile(File(previous, "collection.anki2").toPath(), NOFOLLOW_LINKS))
            // A second interruption may occur between these moves. A missing snapshot has already
            // been put back. Never remove the old collection to make room for the incoming one.
            if (!absent(savedPrefs)) {
                Files.move(savedPrefs.toPath(), prefsFile.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
            }
            check(Files.isRegularFile(prefsFile.toPath(), NOFOLLOW_LINKS))
            // Move large media out of the boot path. A subsequent manual transfer clears this folder.
            if (!absent(live)) {
                check(Files.isDirectory(live.toPath(), NOFOLLOW_LINKS))
                val work = File(data, ".transfer-work")
                Files.createDirectories(work.toPath())
                check(Files.isDirectory(work.toPath(), NOFOLLOW_LINKS))
                move(live, File(work, "rejected-${java.util.UUID.randomUUID()}"))
            }
            move(previous, live)
        }
        // Only our own snapshot files may remain. Never recursively delete the journal.
        check(Files.isDirectory(live.toPath(), NOFOLLOW_LINKS))
        check(Files.isRegularFile(File(live, "collection.anki2").toPath(), NOFOLLOW_LINKS))
        Files.deleteIfExists(partial.toPath())
        Files.deleteIfExists(savedPrefs.toPath())
        Files.delete(journal.toPath())
        ownsJournal = false
    }

    /** Called with the engine and preference locks held and the live database closed. */
    fun install(stage: File, retired: File, activate: () -> Unit) {
        checkReady()
        Files.createDirectory(journal.toPath())
        ownsJournal = true
        // The snapshot remains on this device. The portable file only includes allowlisted settings.
        val old = if (absent(prefsFile)) "{}".toByteArray() else {
            check(Files.isRegularFile(prefsFile.toPath(), NOFOLLOW_LINKS))
            prefsFile.readBytes()
        }
        writeFileAtomically(savedPrefs, old)
        move(live, previous)
        move(stage, live)
        activate()
        move(journal, retired)
        ownsJournal = false
    }

    private fun move(from: File, to: File) {
        check(absent(to))
        Files.move(from.toPath(), to.toPath(), ATOMIC_MOVE)
    }
}

/**
 * Android calls this from the provider and the application, where an exception would stop every launch.
 * While recovery is blocked the engine has no collection folder, so nothing can open or create one.
 * [HostServer] tries again and shows the reason.
 */
fun attachCollection(dataDir: File, collectionDir: File): Boolean = runCatching {
    recoverOfflineTransfer(dataDir, collectionDir)
    AnkiEngine.setCollectionDir(collectionDir)
}.onFailure { AnkiEngine.suspendForRecovery() }.isSuccess

fun recoverOfflineTransfer(dataDir: File, collectionDir: File) = AnkiEngine.transferExclusive {
    TransferSwap(dataDir, collectionDir).recover()
}
