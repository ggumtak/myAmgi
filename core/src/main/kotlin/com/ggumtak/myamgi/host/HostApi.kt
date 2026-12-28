package com.ggumtak.myamgi.host

import anki.collection.Progress
import com.ggumtak.myamgi.engine.AnkiEngine
import com.ggumtak.myamgi.engine.EngineHealth
import com.ggumtak.myamgi.engine.TodayStale
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.write

/**
 * Host functions behind `POST /api/host/<name>`. Engine-only functions are implemented here;
 * shell-only ones delegate to [Platform].
 */
class HostApi(
    val dataDir: File,
    val platform: Platform,
    val ui: UiBundle,
    val events: EventBus,
    val log: HostLog,
    syncTransport: SyncTransport = EngineSyncTransport()
) {
    val prefs = Prefs(File(dataDir, "prefs.json"))
    internal val profile = ProfileStore(dataDir, prefs, platform)
    val progress = ProgressPump(events)
    val backups = BackupService(File(dataDir, "backups"), prefs, log)
    val uploadDir: File = File(dataDir, "tmp/upload")
    val exportDir: File = File(dataDir, "tmp/export")
    val sync = SyncService(
        stateFile = File(dataDir, "host/sync.json"),
        transport = syncTransport,
        events = events,
        progress = progress,
        log = log,
        prefs = prefs,
        backupBeforeDownload = { backups.create("before-full-download") },
        replacing = ::replaceExclusively,
        onRunningChanged = { running, text -> platform.onSyncRunningChanged(running, text) }
    )

    private val transfer by lazy { OfflineTransfer(this) }
    val opened = OpenedFile(this)
    private val importing = mutableListOf<String>()
    internal fun startImport(path: String) { synchronized(importing) { importing += path } }
    internal fun endImport(path: String) { synchronized(importing) { importing -= path } }
    private val collectionAccess = ReentrantReadWriteLock()
    val collectionExclusive: Boolean get() = collectionAccess.isWriteLocked
    // Downloads run under the shared lock of sync.run, so they need a gate of their own.
    private val replaceGate = ReentrantReadWriteLock()
    @Volatile private var replacing = false
    /** Set while the server runs. */
    @Volatile internal var dailyBackup: DailyBackup? = null
        private set

    internal fun startDailyBackup(startMs: Long = DailyBackup.START_MS) {
        dailyBackup = DailyBackup(log, {
            replacing || collectionExclusive || !AnkiEngine.isCollectionOpen() || AnkiEngine.health().activeOp != null
        }, startMs) { backups.daily() }
    }

    internal fun stopDailyBackup() {
        dailyBackup?.stop()
        dailyBackup = null
    }

    @Volatile var applyingTransfer = false
        private set

    private val unsafeCalls = java.util.concurrent.atomic.AtomicInteger()
    /**
     * Refuses new card calls, waits for accepted ones, then keeps every other engine user out until
     * [run] is done. Lock order: profile, backups, engine.
     */
    private fun replaceExclusively(run: () -> Unit) {
        replacing = true
        try {
            replaceGate.write {
                profile.replace { backups.exclusive { AnkiEngine.transferExclusive(run) } }
            }
        } finally {
            replacing = false
        }
    }

    val busyWrite: Boolean get() = busyWrite(AnkiEngine.health())

    fun busyWrite(health: EngineHealth): Boolean =
        unsafeCalls.get() > 0 || profile.writingSnapshot || health.busyWrite ||
            sync.busyForRecovery(health.activeOp != null && health.queuedSync > 0)

    /**
     * Runs [work] when nothing uses the collection, and keeps it that way until [work] returns:
     * new calls are refused, other engine users wait. Null when something was under way.
     */
    fun <T : Any> ifIdle(work: () -> T): T? {
        val lock = collectionAccess.writeLock()
        if (!lock.tryLock()) return null
        installing = true
        return try {
            val engine = AnkiEngine.health()
            if (busyWrite(engine) || engine.activeOp != null || engine.queued > 0 || dailyBackup?.due == true) null
            else backups.exclusive { AnkiEngine.transferExclusive(work) }
        } finally {
            installing = false
            lock.unlock()
        }
    }

    @Volatile private var installing = false

    private fun health(): JsonObject {
        val h = AnkiEngine.health()
        return jsonOf("activeOp" to h.activeOp, "activeSinceMs" to h.activeSinceMs, "queued" to h.queued,
            "waitMs" to h.waitMs, "execMs" to h.execMs, "elapsedMs" to h.elapsedMs)
    }

    private val handlers: Map<String, (JsonObject) -> JsonElement> = mapOf(
        "health" to { _ -> health() },
        "info" to { _ -> info() },
        "prefs.get" to { _ -> prefs.all() },
        "prefs.set" to { changes ->
            if (changes.keys.any(ProfileLedger::protectedKey)) throw HostError(409,
                "이 기록은 더 새로운 버전에서 저장했어요. 앱을 업데이트하면 이어서 이용할 수 있어요.", "profile-protocol")
            prefs.set(changes)
        },
        "profile.snapshot" to { a -> profile.snapshot(a.bool("activity", false)) },
        "profile.commit" to { a -> profile.commit(a) },
        "collection.status" to { _ -> collectionStatus() },
        "sync.status" to { _ -> sync.status() },
        "sync.login" to { a -> sync.login(a.str("user").orEmpty(), a.str("password").orEmpty(), a.str("endpoint")) },
        "sync.logout" to { _ -> sync.logout() },
        "sync.run" to { a -> sync.run(a.str("mode") ?: "normal", forceMedia = a.bool("forceMedia", false)) },
        "sync.abort" to { _ -> sync.abort() },
        "sync.mediaRun" to { _ -> sync.mediaRun() },
        "sync.mediaAbort" to { _ -> sync.abortMedia() },
        "backup.create" to { _ -> entryJson(progress.run("backup") { backups.create("manual") }) },
        "backup.list" to { _ ->
            jsonOf("keep" to backups.keep(), "backups" to backups.list().map { entryJson(it) },
                "autoKeep" to BackupService.AUTO_KEEP, "autoFailedAt" to dailyBackup?.failedAt)
        },
        "backup.restore" to { a ->
            sync.abortMedia()
            // First, while a failure still means that nothing was replaced.
            sync.invalidateMediaCache()
            val safety = profile.replace { progress.run("restore") { backups.restore(a.requireStr("name")) } }
            jsonOf("ok" to true, "safetyBackup" to safety.name)
        },
        "import.file" to { a -> importFile(a) },
        "import.discard" to { a ->
            val path = a.requireStr("path")
            opened.taken(path)
            // A running import deletes its file itself.
            synchronized(importing) { if (path !in importing) discardUpload(path) }
            ok()
        },
        "export.package" to { a -> exportPackage(a) },
        "export.collection" to { a -> exportCollection(a) },
        "transfer.export" to {
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(Date())
            val out = newExportFile("myAmgi-$stamp", "myamgi")
            transfer.export(out.file)
            jsonOf("path" to out.file.absolutePath, "name" to out.name, "size" to out.file.length())
        },
        "transfer.preview" to { a -> transfer.preview(a) },
        "transfer.cancel" to { a -> transfer.cancel(a.requireStr("id")) },
        "transfer.apply" to { a -> transfer.apply(a).also { profile.swapped() } },
        "transfer.list" to { jsonOf("backups" to backups.transferBackups().map(::entryJson)) },
        "log.get" to { _ -> logGet() },
        "platform.share" to { a -> platform.share(hostTempFile(a.requireStr("path")), a.str("name") ?: File(a.requireStr("path")).name); ok() },
        "platform.openExternal" to { a -> platform.openExternal(checkUrl(a.requireStr("url"))); ok() },
        "platform.tts" to { a -> platform.tts(a.requireStr("text"), a.str("lang"), a.double("rate")); ok() },
        "platform.ttsStop" to { _ -> platform.ttsStop(); ok() },
        "platform.clipboardWrite" to { a -> platform.clipboardWrite(a.str("text").orEmpty()); ok() },
        "hanja.lookup" to { a -> platform.hanjaLookup(a.requireStr("text"), a.str("sentence")); ok() },
        "reminder.status" to { _ -> platform.reminderStatus() },
        "reminder.set" to { a ->
            val enabled = a.str("enabled")?.toBooleanStrictOrNull()
            val minute = a.long("minuteOfDay")
            if (enabled == null || minute == null || minute !in 0L..1439L) {
                throw HostError.badRequest("학습 알림 시간과 사용 여부를 확인해 주세요.")
            }
            platform.setReminder(enabled, minute.toInt())
        },
        "reminder.settings" to { _ -> platform.openReminderSettings(); ok() },
        "update.status" to { _ -> platform.updateStatus() },
        "update.check" to { _ -> platform.updateCheck() },
        "update.apply" to { _ -> platform.updateApply() }
        // "platform.exit" is handled by HostServer (it must answer before exiting).
    )

    val names: Set<String> get() = handlers.keys + "platform.exit"

    fun call(name: String, args: JsonObject): JsonElement {
        val h = handlers[name] ?: throw HostError(404, "알 수 없는 기능입니다: $name", "unknown-function")
        // Never queue a stale sync/import to run against a different collection after a swap.
        val lock = when (name) {
            "transfer.export", "transfer.preview", "transfer.cancel", "transfer.apply",
            "backup.restore", "import.file" -> collectionAccess.writeLock()
            "sync.run", "profile.snapshot", "prefs.get",
            "sync.login", "sync.mediaRun", "sync.logout", "prefs.set", "profile.commit",
            // Replacing the collection with a .colpkg holds the write lock.
            "export.package", "export.collection", "backup.create", "import.discard" ->
                collectionAccess.readLock()
            else -> return h(args)
        }
        if (!lock.tryLock()) throw HostError(409, "다른 작업이 끝난 뒤 다시 시도해 주세요.", "busy")
        // Both handlers have their own narrower write guards.
        val unsafe = name != "profile.snapshot" && name != "sync.run" && name != "prefs.get"
        if (name == "transfer.apply") applyingTransfer = true
        if (unsafe) unsafeCalls.incrementAndGet()
        try {
            return h(args)
        } catch (e: Exception) {
            if (e is HostError || !name.startsWith("transfer.")) throw e
            throw HostError(500, "파일 이전 중 오류가 발생했습니다. 저장 공간과 안전 백업을 확인해 주세요.", "transfer-failed", e)
        } finally {
            if (name == "transfer.apply") applyingTransfer = false
            lock.unlock()
            if (unsafe) unsafeCalls.decrementAndGet()
        }
    }

    // The editor, reviewer and official Anki pages call the protobuf API directly.
    internal fun ankiCall(method: String, body: ByteArray): ByteArray {
        dailyBackup?.used()
        // Never refused. Anki's pages ask for it all the time while they work and show a refusal as an error.
        if (method == "latestProgress") return (AnkiEngine.latestProgress() ?: Progress.getDefaultInstance()).toByteArray()
        val importing = method == "importAnkiPackage"
        val lock = if (importing) collectionAccess.writeLock() else collectionAccess.readLock()
        // Abort requests never touch the collection.
        val gate = if (method in AnkiEngine.LOCK_FREE_METHODS) null else replaceGate.readLock()
        if (gate != null && (replacing || !gate.tryLock())) throw HostError(409, "동기화가 끝난 뒤 다시 시도해 주세요.", "busy")
        if (!lock.tryLock()) {
            gate?.unlock()
            throw HostError(409, if (installing) "앱 업데이트 중이니 잠시 후 다시 시도해 주세요." else "파일 이전이 진행 중입니다.", "busy")
        }
        if (importing) unsafeCalls.incrementAndGet()
        return try {
            when {
                importing -> profile.replace { AnkiEngine.rawCall(method, body) }
                method.startsWith("myamgiToday") -> todayCall(method, body)
                else -> AnkiEngine.rawCall(method, body)
            }
        } finally {
            lock.unlock()
            gate?.unlock()
            if (importing) unsafeCalls.decrementAndGet()
        }
    }

    // The session token on its own line, then the unchanged protobuf request.
    private fun todayCall(method: String, body: ByteArray): ByteArray {
        if (!AnkiEngine.todayReviewsFirstV1) throw NoSuchMethodException(method)
        if (method == "myamgiTodayBegin") return AnkiEngine.todayBegin().toByteArray()
        val end = body.indexOf('\n'.code.toByte())
        if (end < 0) throw HostError.badRequest("today-token", "today-token")
        val token = String(body, 0, end, Charsets.US_ASCII)
        val request = body.copyOfRange(end + 1, body.size)
        return try {
            when (method) {
                "myamgiTodayQueue" -> AnkiEngine.todayQueue(token, request)
                "myamgiTodayAnswer" -> AnkiEngine.todayAnswer(token, request)
                else -> throw NoSuchMethodException(method)
            }
        } catch (e: TodayStale) {
            throw HostError(409, "today-stale", "today-stale")
        } catch (e: IllegalArgumentException) {
            throw HostError.badRequest(e.message ?: "today-answer", "today-answer")
        }
    }

    private fun ok() = jsonOf("ok" to true)

    fun info(): JsonObject {
        val p = platform.info()
        return jsonOf(
            "appVersion" to p.appVersion,
            "build" to p.build,
            "flavor" to p.flavor,
            "platform" to p.platform,
            "device" to p.device,
            "studyReminders" to p.studyReminders,
            "autoInstall" to p.autoInstall,
            "offlineTransfer" to true,
            "profileProtocol" to UiBundle.PROFILE_PROTOCOL,
            "uiVersion" to ui.version(),
            "backendVersion" to BACKEND_VERSION,
            "todayReviewsFirstV1" to AnkiEngine.todayReviewsFirstV1,
            // Only our modified build reports the feature. The public build needs no notice of its own.
            "engineSource" to ENGINE_SOURCE.takeIf { AnkiEngine.todayReviewsFirstV1 }
        )
    }

    fun collectionStatus(): JsonObject {
        val dir = runCatching { AnkiEngine.getCollectionDir() }.getOrNull()
        val col = dir?.let { File(it, "collection.anki2") }
        return jsonOf(
            "open" to AnkiEngine.isCollectionOpen(),
            "path" to col?.absolutePath,
            // the WAL holds recent changes until the next checkpoint
            "size" to listOfNotNull(col, col?.let { File(it.path + "-wal") }).filter { it.isFile }.sumOf { it.length() },
            "mediaDir" to dir?.let { File(it, "collection.media").absolutePath },
            "lastError" to log.lastError()
        )
    }

    private fun entryJson(e: BackupService.Entry) = jsonOf("name" to e.name, "size" to e.size, "time" to e.time, "auto" to e.auto)

    private fun logGet(): JsonObject {
        val (lines, errors) = log.snapshot()
        return jsonOf("lines" to lines, "errors" to errors, "text" to lines.joinToString("\n"))
    }

    private fun checkUrl(url: String): String {
        val lower = url.lowercase(Locale.ROOT)
        if (!(lower.startsWith("https://") || lower.startsWith("http://") || lower.startsWith("mailto:"))) {
            throw HostError.badRequest("열 수 없는 주소입니다: $url", "bad-url")
        }
        return url
    }

    /** A file the host created or received: must live under `dataDir/tmp`. */
    fun hostTempFile(path: String): File {
        val root = File(dataDir, "tmp").canonicalFile
        val f = File(path).canonicalFile
        if (!f.path.startsWith(root.path + File.separator) || !f.isFile) {
            throw HostError(403, "이 파일은 사용할 수 없습니다.", "path-not-allowed")
        }
        return f
    }

    // --- Import / export ---

    /**
     * Classifies an uploaded file. `.apkg` and text files continue in the official import pages
     * (the returned `route`); `.colpkg` replaces the whole collection, so it only runs with
     * `replace: true` (after an automatic backup), otherwise `needsConfirm` is returned.
     */
    fun importFile(a: JsonObject): JsonObject {
        opened.taken(a.requireStr("path"))
        val file = hostTempFile(a.requireStr("path"))
        val name = a.str("name") ?: file.name
        val ext = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val encoded = URLEncoder.encode(file.absolutePath, "UTF-8").replace("+", "%20")
        return when (ext) {
            "apkg", "zip" -> jsonOf("kind" to "apkg", "path" to file.absolutePath, "route" to "/import-anki-package/$encoded")
            "colpkg" -> {
                if (!a.bool("replace", false)) {
                    jsonOf("kind" to "colpkg", "path" to file.absolutePath, "needsConfirm" to true, "route" to null)
                } else {
                    sync.abortMedia()
                    val safety = try {
                        progress.run("import") {
                            sync.invalidateMediaCache()
                            val b = backups.create("before-colpkg-import", prune = false)
                            profile.replace { AnkiEngine.importColpkg(file.absolutePath) }
                            backups.prune()
                            b
                        }
                    } finally {
                        // Finished (either way): the full-size upload copy is no longer needed.
                        discardUpload(file.absolutePath)
                    }
                    log.info("collection replaced from $name")
                    jsonOf("kind" to "colpkg", "path" to file.absolutePath, "imported" to true, "safetyBackup" to safety.name, "route" to null)
                }
            }
            "txt", "csv", "tsv" -> {
                val detectedEncoding = CsvEncoding.ensureUtf8(file)
                log.info("csv normalized: $name ($detectedEncoding -> UTF-8)")
                jsonOf(
                    "kind" to "csv",
                    "path" to file.absolutePath,
                    "route" to "/import-csv/$encoded",
                    "detectedEncoding" to detectedEncoding
                )
            }
            else -> throw unsupportedFile(name)
        }
    }

    fun exportPackage(a: JsonObject): JsonObject {
        val deckId = a.long("deckId")?.takeIf { it > 0 }
        val base = if (deckId != null) {
            AnkiEngine.getDeckNames().firstOrNull { it.id == deckId }?.name
                ?: throw HostError(404, "덱을 찾을 수 없습니다: $deckId", "deck-not-found")
        } else {
            "myAmgi-전체"
        }
        val legacy = a.bool("legacy", false)
        val out = newExportFile(safeFileName(base.replace("::", "_")), "apkg")
        val count = progress.run("export") {
            AnkiEngine.exportApkg(
                out.file.absolutePath, deckId,
                includeScheduling = a.bool("withScheduling", true),
                includeMedia = a.bool("withMedia", true),
                legacy = legacy
            )
        }
        log.info("exported ${out.name} ($count notes)")
        return jsonOf("path" to out.file.absolutePath, "name" to out.name, "notes" to count, "size" to out.file.length())
    }

    internal fun writeCollection(file: File, withMedia: Boolean, legacy: Boolean) =
        AnkiEngine.exportColpkg(file.absolutePath, includeMedia = withMedia, legacy = legacy)

    fun exportCollection(a: JsonObject): JsonObject {
        val stamp = SimpleDateFormat("yyyyMMdd-HHmm", Locale.ROOT).format(Date())
        val out = newExportFile("myAmgi-$stamp", "colpkg")
        progress.run("export") {
            writeCollection(out.file, withMedia = a.bool("withMedia", true), legacy = a.bool("legacy", false))
        }
        log.info("exported ${out.name}")
        return jsonOf("path" to out.file.absolutePath, "name" to out.name, "size" to out.file.length())
    }

    /**
     * On-disk names stay ASCII: a JVM running under a non-UTF-8 locale cannot name files the way the
     * Rust backend does. The display name travels separately ([ExportFile.name]).
     */
    private fun newExportFile(base: String, ext: String): ExportFile {
        exportDir.mkdirs()
        runCatching { cleanTemp() }
        val f = File(exportDir, "export-${UUID.randomUUID().toString().take(12)}.$ext")
        return ExportFile(f, "$base.$ext")
    }

    private class ExportFile(val file: File, val name: String)

    /**
     * Deletes temp uploads/exports older than [maxAgeMillis] (default [TEMP_MAX_AGE_MILLIS]).
     * Called at start and before every new upload/export, so large copies do not pile up.
     */
    fun cleanTemp(maxAgeMillis: Long = TEMP_MAX_AGE_MILLIS) {
        val cutoff = System.currentTimeMillis() - maxAgeMillis
        for (d in listOf(uploadDir, exportDir)) {
            d.listFiles()?.filter { it.isFile && it.lastModified() < cutoff }?.forEach { it.delete() }
        }
    }

    /**
     * Deletes an upload once its import has finished (success or failure). Only files directly in
     * [uploadDir] are touched; anything else is ignored.
     */
    fun discardUpload(path: String?) {
        if (path.isNullOrBlank()) return
        runCatching {
            val f = File(path).canonicalFile
            if (f.parentFile == uploadDir.canonicalFile && f.isFile && f.delete()) {
                log.info("upload removed after import: ${f.name}")
            }
        }
    }

    companion object {
        /** What [importFile] knows. */
        val IMPORTABLE = setOf("apkg", "zip", "colpkg", "txt", "csv", "tsv")

        fun unsupportedFile(name: String) =
            HostError.badRequest("가져올 수 없는 파일 형식입니다: $name (.apkg, .colpkg, .txt, .csv, .tsv)", "unsupported-type")

        /** Temp uploads/exports live at most this long (an export must stay until saved or shared). */
        const val TEMP_MAX_AGE_MILLIS: Long = 60 * 60 * 1000L

        /** Source and licences of the engine in tools/backend/lock.json. */
        const val ENGINE_SOURCE = "https://github.com/ggumtak/myAmgi/releases/tag/engine-v1-428375b53e9f"

        val BACKEND_VERSION: String =
            "Anki ${net.ankiweb.rsdroid.BuildConfig.ANKI_DESKTOP_VERSION} (anki-backend 0.1.77)"

        fun safeFileName(name: String): String {
            val cleaned = name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim().trim('.')
            return cleaned.ifEmpty { "file" }.take(120)
        }
    }
}
