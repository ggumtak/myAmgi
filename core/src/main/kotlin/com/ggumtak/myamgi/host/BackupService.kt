package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * `.colpkg` backups in [dir], named like Anki's own (`backup-YYYY-MM-DD-HH.MM.SS.colpkg`) so Anki
 * desktop recognizes them. Backups exclude media, like Anki's automatic backups.
 * Pruned to the `backup.keep` preference (default [DEFAULT_KEEP]) after every new backup.
 * The ones [daily] makes are named `auto-…` and have a limit of their own, so neither kind pushes out the other.
 */
class BackupService(
    val dir: File,
    private val prefs: Prefs,
    private val log: HostLog,
    /** Writes a collection package to the given file (injected for tests; default = engine export without media). */
    private val writer: (File) -> Unit = { f -> AnkiEngine.exportColpkg(f.absolutePath, includeMedia = false) },
    private val clock: () -> Long = System::currentTimeMillis
) {
    data class Entry(val name: String, val size: Long, val time: Long) {
        val auto: Boolean get() = name.startsWith(AUTO)
    }

    private val lock = Any()

    // Full, manually restorable backups must not be pruned with automatic media-free backups.
    internal val transfers = File(dir, "transfers")

    internal fun transferBackups(): List<Entry> =
        transfers.listFiles().orEmpty().filter { it.isFile && it.name.endsWith(".myamgi") && !it.name.startsWith(".") }
            .map { Entry(it.name, it.length(), it.lastModified()) }.sortedByDescending { it.time }

    internal fun beforeTransfer(work: File, write: (File) -> Unit): Entry =
        save(transfers, "myamgi-${java.util.UUID.randomUUID()}.myamgi", write, work)

    /** Take this lock before the engine's, like [create] does. */
    internal fun <T> exclusive(run: () -> T): T = synchronized(lock, run)

    /** Creates a backup now. [reason] is only logged ("manual", "before-restore", ...). */
    fun create(reason: String, prune: Boolean = true): Entry = synchronized(lock) {
        dir.mkdirs()
        val stamp = SimpleDateFormat("yyyy-MM-dd-HH.mm.ss", Locale.ROOT).format(Date(clock()))
        var target = File(dir, "backup-$stamp.colpkg")
        var n = 1
        while (target.exists()) target = File(dir, "backup-$stamp-${n++}.colpkg")
        val entry = save(dir, target.name, writer)
        log.info("backup created (${reason}): ${entry.name} ${entry.size} bytes")
        if (prune) prune(spare = setOf(entry.name))
        entry
    }

    private fun save(folder: File, name: String, write: (File) -> Unit, tempDir: File = folder): Entry {
        folder.mkdirs()
        val target = File(folder, name)
        val partial = File(tempDir, ".$name.part")
        try {
            write(partial)
            if (target.exists() || !partial.renameTo(target)) throw IllegalStateException("백업 파일 이름을 바꾸지 못했습니다")
        } finally {
            partial.delete()
        }
        return Entry(name, target.length(), target.lastModified())
    }

    fun list(): List<Entry> {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".colpkg") && !f.name.startsWith(".") }
            ?: return emptyList()
        return files.map { Entry(it.name, it.length(), it.lastModified()) }
            .sortedWith(compareByDescending<Entry> { it.time }.thenByDescending { it.name })
    }

    fun keep(): Int = prefs.int("backup.keep", DEFAULT_KEEP).coerceIn(1, 500)

    /**
     * Deletes the oldest backups beyond [keep]. Returns the deleted names. A clock that was set
     * back dates a new backup before the others, so the ones in [spare] stay whatever their time.
     */
    fun prune(keep: Int = keep(), spare: Set<String> = emptySet()): List<String> = synchronized(lock) {
        thin(list().filter { !it.auto }, keep, spare)
    }

    private fun thin(all: List<Entry>, keep: Int, spare: Set<String>): List<String> {
        val (spared, others) = all.partition { it.name in spare }
        val doomed = others.drop((keep - spared.size).coerceAtLeast(0))
        doomed.forEach { File(dir, it.name).delete() }
        if (doomed.isNotEmpty()) log.info("backup pruned: ${doomed.joinToString()}")
        return doomed.map { it.name }
    }

    /**
     * The automatic backup of the learning day that ends at [dayEnd]. Does nothing if that day has one,
     * or if nothing changed since the last one. [write] fills the empty folder it is given with one package.
     */
    internal fun daily(
        dayEnd: Long = AnkiEngine.dayEnd() * 1000,
        changedAt: Long = AnkiEngine.changedAt(),
        room: () -> Unit = { TransferSpace().requireFree(dir, AnkiEngine.getCollectionFile().length()) },
        write: (File) -> Unit = { AnkiEngine.finishBackup(AnkiEngine.startBackup(it)) }
    ): Entry? = synchronized(lock) {
        val now = clock()
        val made = list().filter { it.auto && it.time <= now }
        if (made.any { it.time >= dayEnd - DAY_MS || it.time > changedAt }) return null
        val work = File(dir, ".daily")
        try {
            work.deleteRecursively()
            check(work.mkdirs()) { "no folder" }
            // Nobody asked for this file, so it must never take the space a grade needs.
            room()
            write(work)
            val file = work.listFiles().orEmpty().single { it.length() > 0 }
            // Dated when it began: a card graded while it was written is a change it does not hold.
            file.setLastModified(now)
            val stamp = SimpleDateFormat("yyyy-MM-dd-HH.mm.ss", Locale.ROOT).format(Date(now))
            val target = File(dir, "$AUTO$stamp.colpkg")
            check(!target.exists() && file.renameTo(target)) { "rename" }
            log.info("backup created (daily): ${target.name} ${target.length()} bytes")
            thin(list().filter { it.auto }, AUTO_KEEP, setOf(target.name))
            Entry(target.name, target.length(), target.lastModified())
        } finally {
            work.deleteRecursively()
        }
    }

    fun file(name: String): File {
        if (name.isEmpty() || name.contains('/') || name.contains('\\') || name.startsWith(".") || !name.endsWith(".colpkg")) {
            throw HostError.badRequest("잘못된 백업 이름입니다: $name", "invalid-name")
        }
        val f = File(dir, name)
        if (!f.isFile) throw HostError(404, "백업을 찾을 수 없습니다: $name", "not-found")
        return f
    }

    /** Backs up the current collection, then replaces it with backup [name]. */
    fun restore(name: String): Entry = synchronized(lock) {
        val source = file(name)
        val safety = create("before-restore", prune = false)
        log.info("restoring backup $name (safety backup ${safety.name})")
        AnkiEngine.importColpkg(source.absolutePath)
        prune(spare = setOf(safety.name, name))
        safety
    }

    companion object {
        const val DEFAULT_KEEP = 20
        const val AUTO_KEEP = 7
        private const val AUTO = "auto-"
        private const val DAY_MS = 86_400_000L
    }
}
