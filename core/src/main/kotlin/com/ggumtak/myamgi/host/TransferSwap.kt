package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE

/**
 * The sole commit point is renaming the pending directory after both the new collection and prefs
 * work. While it contains "previous", even a process death must roll BOTH back. The permanent,
 * user-visible safety package lives elsewhere. Keep the journal and collection on one filesystem.
 */
internal class TransferSwap(private val data: File, private val live: File) {
    private val journal = File(data, ".transfer-pending")
    private val previous = File(journal, "previous")
    private val savedPrefs = File(journal, "prefs.json")
    private val prefsFile = File(data, "prefs.json")

    fun recover() {
        if (!journal.exists()) return
        if (previous.isDirectory) {
            // A second interruption may occur between these moves. A missing snapshot has already
            // been put back. Never remove the old collection to make room for the incoming one.
            if (savedPrefs.exists()) move(savedPrefs, prefsFile)
            // Move large media out of the boot path. A subsequent manual transfer clears this folder.
            if (live.exists()) {
                val work = File(data, ".transfer-work").apply { mkdirs() }
                move(live, File(work, "rejected-${java.util.UUID.randomUUID()}"))
            }
            move(previous, live)
        }
        check(journal.deleteRecursively()) { "이전 작업의 임시 파일을 정리하지 못했습니다." }
    }

    /** Called with the engine and preference locks held and the live database closed. */
    fun install(stage: File, retired: File, activate: () -> Unit) {
        check(journal.mkdir()) { "이전 작업 공간을 만들지 못했습니다." }
        // The snapshot remains on this device. The portable file only includes allowlisted settings.
        val old = if (prefsFile.exists()) prefsFile.readBytes() else "{}".toByteArray()
        writeFileAtomically(savedPrefs, old)
        move(live, previous)
        move(stage, live)
        activate()
        move(journal, retired)
    }

    private fun move(from: File, to: File) {
        Files.move(from.toPath(), to.toPath(), ATOMIC_MOVE)
    }
}

/** Also called by the Android provider, which can run before Application.onCreate. */
fun recoverOfflineTransfer(dataDir: File, collectionDir: File) = AnkiEngine.transferExclusive {
    TransferSwap(dataDir, collectionDir).recover()
}
