package com.ggumtak.myamgi.engine

import anki.card_rendering.RenderCardResponse
import anki.cards.Card
import anki.collection.OpChanges
import anki.collection.Progress
import anki.deck_config.DeckConfig
import anki.deck_config.DeckConfigsForUpdate
import anki.deck_config.UpdateDeckConfigsMode
import anki.decks.Deck
import anki.decks.DeckNameId
import anki.decks.DeckTreeNode
import anki.decks.SetDeckCollapsedRequest
import anki.generic.Empty
import anki.generic.Json
import anki.import_export.CsvMetadata
import anki.import_export.CsvMetadataRequest
import anki.import_export.ExportAnkiPackageOptions
import anki.import_export.ExportLimit
import anki.import_export.ImportAnkiPackageOptions
import anki.import_export.ImportAnkiPackageUpdateCondition
import anki.import_export.ImportResponse
import anki.notes.Note
import anki.notetypes.Notetype
import anki.notetypes.NotetypeNameId
import anki.scheduler.BuryOrSuspendCardsRequest
import anki.scheduler.CardAnswer
import anki.scheduler.QueuedCards
import anki.scheduler.SchedulingStates
import anki.search.SortOrder
import anki.sync.FullUploadOrDownloadRequest
import anki.sync.MediaSyncStatusResponse
import anki.sync.SyncAuth
import anki.sync.SyncCollectionResponse
import anki.sync.SyncLoginRequest
import anki.sync.SyncStatusResponse
import com.google.protobuf.ByteString
import net.ankiweb.rsdroid.Backend
import net.ankiweb.rsdroid.BackendFactory
import java.io.File
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Method
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap

/**
 * Lightweight mtime snapshot of the local `collection.media` directory and `collection.media.db`
 * database, used to detect local media changes without scanning thousands of files.
 */
data class MediaFingerprint(val dirMtime: Long, val dbMtime: Long)

/**
 * Thread-safe singleton wrapper around official Anki 26.09.4 Rust backend.
 *
 * IMPORTANT: `Backend.isOpen()` only checks if the Rust backend handle is alive,
 * NOT whether a collection is currently opened. We therefore track [collectionOpened]
 * explicitly alongside [backend].
 */
object AnkiEngine {
    private val lock = Any()
    @Volatile internal var slowOperation: (String) -> Unit = {}
    internal val monitor = EngineMonitor(lock) { slowOperation(it) }
    fun health() = monitor.health()
    private fun <T> measured(op: String, block: () -> T): T = monitor.measured(op, block)

    @Volatile
    private var backend: Backend? = null

    @Volatile
    private var collectionOpened: Boolean = false
        set(value) {
            if (field && !value) forgetToday()
            field = value
            dayEnds = 0
            if (value) rollover = readRollover()
        }

    /** End of the learning day [startDay] last prepared, in seconds. Zero for a collection just opened. */
    private var dayEnds = 0L

    @Volatile
    private var collectionDir: File? = null

    @Volatile
    private var canonicalMediaDir: File? = null

    private val rawMethodCache = ConcurrentHashMap<String, Method>()

    private val nativeLock = Any()

    @Volatile
    private var nativeLoaded: Boolean = false

    /**
     * Loads the native backend library. Must be set by the shell before the first engine call:
     * Android sets `{ System.loadLibrary("rsdroid") }`, desktop and JVM tests set
     * `{ net.ankiweb.rsdroid.testing.RustBackendLoader.ensureSetup() }`.
     *
     * anki-backend 0.1.77 has no static initializer in `NativeMethods`, so the library has to be
     * loaded before any [Backend] is created; [ensureNativeLoaded] runs this exactly once (until it succeeds)
     * and [getOrCreateBackendLocked] always calls it first.
     */
    @Volatile
    var nativeLoader: () -> Unit = {
        throw IllegalStateException("AnkiEngine.nativeLoader is not set (the shell must load the native backend)")
    }

    /** Runs [nativeLoader] once. Safe to call repeatedly and from any thread. */
    fun ensureNativeLoaded() {
        if (nativeLoaded) return
        synchronized(nativeLock) {
            if (nativeLoaded) return
            nativeLoader()
            nativeLoaded = true
        }
    }

    /**
     * Android compatibility shim: `context` is an `android.content.Context`. Resolved reflectively so this
     * module stays free of Android APIs; the collection lives in `<filesDir>/anki_collection` as before.
     * New code should call [setCollectionDir].
     */
    fun initDirectory(context: Any) {
        val app = runCatching { context.javaClass.getMethod("getApplicationContext").invoke(context) }.getOrNull()
            ?: context
        val filesDir = app.javaClass.getMethod("getFilesDir").invoke(app) as File
        setCollectionDir(File(filesDir, "anki_collection"))
    }

    /** For JVM unit tests or custom storage roots. */
    fun setCollectionDir(dir: File) {
        measured("setCollectionDir") {
            if (collectionDir?.absolutePath != dir.absolutePath || canonicalMediaDir == null) {
                closeCollectionOnlyLocked()
                if (!dir.exists()) dir.mkdirs()
                val mediaDir = File(dir, "collection.media").apply {
                    if (!exists()) mkdirs()
                }.canonicalFile
                collectionDir = dir
                canonicalMediaDir = mediaDir
            }
        }
    }

    fun getCollectionDir(): File =
        collectionDir ?: throw IllegalStateException("AnkiEngine collection directory not set (call setCollectionDir)")

    fun getCollectionFile(): File = File(getCollectionDir(), "collection.anki2")

    fun getMediaDir(): File {
        canonicalMediaDir?.let { return it }
        val media = File(getCollectionDir(), "collection.media").apply {
            if (!exists()) mkdirs()
        }.canonicalFile
        canonicalMediaDir = media
        return media
    }

    fun isCollectionOpen(): Boolean = collectionOpened && backend?.isOpen() == true

    private fun getOrCreateBackendLocked(): Backend {
        val current = backend
        if (current != null && current.isOpen()) return current
        ensureNativeLoaded()
        val created = BackendFactory.getBackend(listOf("ko", "en"))
        backend = created
        collectionOpened = false
        return created
    }

    fun ensureOpen(): Backend = measured("ensureOpen") {
        val b = getOrCreateBackendLocked()
        if (!collectionOpened) {
            val colFile = getCollectionFile()
            colFile.parentFile?.mkdirs()
            val media = getMediaDir()
            if (!media.exists()) media.mkdirs()
            b.openCollection(colFile.absolutePath)
            collectionOpened = true
            startDay(b)
        }
        b
    }

    /**
     * The first clock read of a learning day returns every card buried yesterday to its queue, and the
     * backend commits those one by one: a disk flush per card, seconds on a phone. Do the same read
     * inside one transaction. It changes nothing else, and if it fails the ordinary read does the work.
     */
    private fun startDay(b: Backend) {
        if (System.currentTimeMillis() / 1000 < dayEnds) return
        runCatching { oneCommit(b) { b.schedTimingToday().nextDayAt } }
            .onSuccess { dayEnds = it }
            .onFailure { slowOperation("startDay failed: ${it.javaClass.simpleName}") }
    }

    /** A transaction left open would swallow every later write, so the collection is reopened if one cannot be closed. */
    internal fun <T> oneCommit(b: Backend, command: (String) -> Unit = { transaction(b, it) }, block: () -> T): T {
        command("begin")
        try {
            return block().also { command("commit") }
        } catch (t: Throwable) {
            try {
                command("rollback")
            } catch (_: Throwable) {
                collectionOpened = false
                runCatching { b.closeCollection(false) }
                b.openCollection(getCollectionFile().absolutePath)
                collectionOpened = true
            }
            throw t
        }
    }

    private fun transaction(b: Backend, kind: String) {
        invokeRaw(b, "runDbCommand", Json.newBuilder()
            .setJson(ByteString.copyFromUtf8("""{"kind":"$kind"}""")).build().toByteArray())
    }

    private fun closeCollectionOnlyLocked() {
        val b = backend
        if (b != null && b.isOpen() && collectionOpened) {
            runCatching { b.closeCollection(false) }
        }
        collectionOpened = false
    }

    fun closeCollection() = measured("closeCollection") {
        closeCollectionOnlyLocked()
    }

    /** Hold the same lock as all collection operations from the final backup through reopen/rollback. */
    internal fun <T> transferExclusive(block: () -> T): T = measured("transfer", block)

    /** A failed close must stop the transfer before it moves any files. */
    internal fun closeForTransfer() = measured("closeForTransfer") {
        if (collectionOpened) {
            checkNotNull(backend).closeCollection(false)
            collectionOpened = false
        }
    }

    /** On rollback failure only startup recovery may reinstall the collection directory. */
    internal fun suspendForRecovery() = measured("suspendForRecovery") {
        closeAll()
        collectionDir = null
        canonicalMediaDir = null
    }

    /** Import into a private, empty directory. The host owns its cleanup and any subsequent swap. */
    internal fun stageTransfer(pkg: File, target: File): TransferSummary {
        ensureNativeLoaded()
        return BackendFactory.getBackend(listOf("ko", "en")).use { it.stageCollection(pkg, target) }
    }

    fun closeAll() = measured("closeAll") {
        closeCollectionOnlyLocked()
        runCatching { backend?.close() }
        backend = null
    }

    fun <T> withBackend(block: (Backend) -> T): T = withBackend("backend", block)

    internal fun <T> withBackend(op: String, block: (Backend) -> T): T = measured(op) {
        block(ensureOpen())
    }

    // --- Decks ---

    // A zero timestamp makes the backend skip due-count calculation (all counts 0), so pass "now" in seconds.
    fun deckTree(): DeckTreeNode = withBackend("deckTree") { it.deckTree(System.currentTimeMillis() / 1000L) }

    fun getDeckNames(): List<DeckNameId> = withBackend("getDeckNames") { it.getDeckNames(false, true) }

    fun createDeck(name: String): Long = withBackend("createDeck") { b ->
        val deck = Deck.newBuilder()
            .setName(name.trim())
            .setCommon(Deck.Common.getDefaultInstance())
            .setNormal(Deck.Normal.newBuilder().setConfigId(1L).build())
            .build()
        b.addDeck(deck).id
    }

    fun renameDeck(deckId: Long, newName: String) = withBackend("renameDeck") { b ->
        b.renameDeck(deckId, newName.trim())
    }

    fun deleteDeck(deckId: Long) = withBackend("deleteDeck") { b ->
        b.removeDecks(listOf(deckId))
    }

    fun setDeckCollapsed(deckId: Long, collapsed: Boolean) = withBackend("setDeckCollapsed") { b ->
        b.setDeckCollapsed(deckId, collapsed, SetDeckCollapsedRequest.Scope.REVIEWER)
    }

    fun setCurrentDeck(deckId: Long) = withBackend("setCurrentDeck") { b ->
        b.setCurrentDeck(deckId)
    }

    // --- Study & Scheduling ---

    // "Today" sessions. This object owns the only one, under the engine lock like every other call.
    private val boot = java.lang.Long.toHexString(SecureRandom().nextLong())
    private var openCount = 0L
    private var nextSession = 1L
    private var today: TodaySession? = null
    /** Learning day in which the ordinary queue was last brought up to date by [todayBegin]. */
    private var todayDay = 0L
    /** Day start hour the open collection was read with. Null without Today support. */
    private var rollover: Int? = null
    @Volatile private var todaySupport: Boolean? = null

    /** Whether the loaded engine can put reviews first for Today only. False if it cannot be loaded. */
    val todayReviewsFirstV1: Boolean
        get() = todaySupport ?: runCatching { ensureNativeLoaded() }.isSuccess
            .let { loaded -> loaded && TodayWire.supported().also { todaySupport = it } }

    private fun forgetToday() {
        openCount++
        today = null
        todayDay = 0
        rollover = null
    }

    private fun readRollover(): Int? =
        if (!todayReviewsFirstV1) null
        else runCatching { backend?.getPreferences()?.scheduling?.rollover }.getOrNull()

    /**
     * Starts a Today session and returns `"<token> <end of the learning day in seconds>"`. The token
     * goes back with every [todayQueue] and [todayAnswer]. There is no call to leave: the next
     * ordinary fetch or answer, the next begin, or closing the collection ends the session.
     */
    fun todayBegin(): String = withBackend("todayBegin") { opened ->
        check(todayReviewsFirstV1) { "Today is not supported by this engine" }
        var b = opened
        // A sync, or undoing the preference, can change the day start behind the engine's cached
        // clock. Only reopening is certain to refresh both the clock and the queue.
        if (rollover != null && readRollover() != rollover) {
            closeCollectionOnlyLocked()
            b = ensureOpen()
        }
        if (today != null) endToday(b)
        startDay(b)
        val day = b.schedTimingToday().nextDayAt
        // The engine starts a new day (unbury, drop yesterday's undo) on a fetch in the mode the
        // attached queue was built in. Switching modes first would throw that queue away unseen.
        if (todayDay != day) b.getQueuedCards(1, false)
        todayDay = day
        check(nextSession < Long.MAX_VALUE) { "No Today sessions left" }
        val session = TodaySession(openCount, nextSession++, day)
        today = session
        "${token(session)} $day"
    }

    private fun token(session: TodaySession) = "$boot.${session.open}.${session.id}"

    private fun session(token: String): TodaySession =
        today?.takeIf { token(it) == token } ?: throw TodayStale()

    /** `GetQueuedCardsRequest` in, `QueuedCards` out, reviews first. */
    fun todayQueue(token: String, request: ByteArray): ByteArray = withBackend("todayQueue") { b ->
        invokeRaw(b, "getQueuedCards", TodayWire.queue(request, session(token).id))
    }

    /** `CardAnswer` in, `OpChanges` out. The token is the one the answered card was shown under. */
    fun todayAnswer(token: String, answer: ByteArray): ByteArray = withBackend("todayAnswer") { b ->
        val id = session(token).id
        val state = CardAnswer.parseFrom(answer).newState
        require(!state.hasCustomData() || validCustomData(state.customData)) { "Invalid custom data" }
        invokeRaw(b, "answerCard", TodayWire.answer(answer, id))
    }

    /** The engine refuses ordinary answers during Today, so ordinary study ends it first. */
    private fun endToday(b: Backend) {
        val ending = today ?: return
        today = null
        // The engine does the same on its own at the next ordinary fetch. Never fail that call here.
        runCatching {
            if (b.schedTimingToday().nextDayAt != ending.day) {
                invokeRaw(b, "getQueuedCards", TodayWire.queue(ByteArray(0), ending.id))
            }
            invokeRaw(b, "getQueuedCards", TodayWire.end(ending.id))
        }.onFailure { slowOperation("todayEnd failed: ${it.javaClass.simpleName}") }
    }

    fun getQueuedCards(fetchLimit: Int = 5): QueuedCards = withBackend("getQueuedCards") { b ->
        endToday(b)
        b.getQueuedCards(fetchLimit, false)
    }

    fun describeNextStates(states: SchedulingStates): List<String> = withBackend("describeNextStates") { b ->
        b.describeNextStates(states)
    }

    fun answerCard(
        cardId: Long,
        states: SchedulingStates,
        rating: CardAnswer.Rating,
        millisecondsTaken: Int
    ): OpChanges = withBackend("answerCard") { b ->
        endToday(b)
        val newState = when (rating) {
            CardAnswer.Rating.AGAIN -> states.again
            CardAnswer.Rating.HARD -> states.hard
            CardAnswer.Rating.GOOD -> states.good
            CardAnswer.Rating.EASY -> states.easy
            else -> states.good
        }
        val answer = CardAnswer.newBuilder()
            .setCardId(cardId)
            .setCurrentState(states.current)
            .setNewState(newState)
            .setRating(rating)
            .setAnsweredAtMillis(System.currentTimeMillis())
            .setMillisecondsTaken(millisecondsTaken.coerceIn(100, 60_000))
            .build()
        b.answerCard(answer)
    }

    fun renderExistingCard(cardId: Long, browser: Boolean = false): RenderCardResponse = withBackend("renderExistingCard") { b ->
        b.renderExistingCard(cardId, browser, false)
    }

    fun getCard(cardId: Long): Card = withBackend("getCard") { it.getCard(cardId) }

    fun getNote(noteId: Long): Note = withBackend("getNote") { it.getNote(noteId) }

    fun cardsOfNote(noteId: Long): List<Long> = withBackend("cardsOfNote") { it.cardsOfNote(noteId) }

    fun suspendCards(cardIds: List<Long>) = withBackend("suspendCards") { b ->
        b.buryOrSuspendCards(cardIds, emptyList(), BuryOrSuspendCardsRequest.Mode.SUSPEND)
    }

    fun buryCards(cardIds: List<Long>) = withBackend("buryCards") { b ->
        b.buryOrSuspendCards(cardIds, emptyList(), BuryOrSuspendCardsRequest.Mode.BURY_USER)
    }

    fun undo(): Boolean = withBackend("undo") { b ->
        runCatching { b.undo() }.isSuccess
    }

    fun redo(): Boolean = withBackend("redo") { b ->
        runCatching { b.redo() }.isSuccess
    }

    // --- Notes & Search ---

    fun addNote(notetypeId: Long, deckId: Long, fields: List<String>, tags: List<String>): Long = withBackend("addNote") { b ->
        val note = b.newNote(notetypeId).toBuilder()
            .clearFields()
            .addAllFields(fields)
            .clearTags()
            .addAllTags(tags.filter { it.isNotBlank() })
            .build()
        b.addNote(note, deckId).noteId
    }

    fun updateNote(noteId: Long, fields: List<String>, tags: List<String>) = withBackend("updateNote") { b ->
        val existing = b.getNote(noteId)
        val updated = existing.toBuilder()
            .clearFields()
            .addAllFields(fields)
            .clearTags()
            .addAllTags(tags.filter { it.isNotBlank() })
            .build()
        b.updateNotes(listOf(updated), false)
    }

    fun removeNotes(noteIds: List<Long>) = withBackend("removeNotes") { b ->
        b.removeNotes(noteIds, emptyList())
    }

    fun searchNotes(query: String): List<Long> = withBackend("searchNotes") { b ->
        b.searchNotes(query, SortOrder.newBuilder().setNone(Empty.getDefaultInstance()).build())
    }

    fun searchCards(query: String): List<Long> = withBackend("searchCards") { b ->
        b.searchCards(query, SortOrder.newBuilder().setNone(Empty.getDefaultInstance()).build())
    }

    fun moveCardsToDeck(cardIds: List<Long>, deckId: Long) = withBackend("moveCardsToDeck") { b ->
        b.setDeck(cardIds, deckId)
    }

    // --- Notetypes & Unlimited Templates/CSS ---

    fun getNotetypeNames(): List<NotetypeNameId> = withBackend("getNotetypeNames") { it.getNotetypeNames() }

    fun getNotetype(notetypeId: Long): Notetype = withBackend("getNotetype") { it.getNotetype(notetypeId) }

    fun updateNotetype(notetype: Notetype): OpChanges = withBackend("updateNotetype") { it.updateNotetype(notetype) }

    fun updateNotetypeCss(notetypeId: Long, css: String): OpChanges = withBackend("updateNotetypeCss") { b ->
        val nt = b.getNotetype(notetypeId)
        val updated = nt.toBuilder()
            .setConfig(nt.config.toBuilder().setCss(css).build())
            .build()
        b.updateNotetype(updated)
    }

    fun updateNotetypeTemplate(
        notetypeId: Long,
        ord: Int,
        questionFormat: String? = null,
        answerFormat: String? = null
    ): OpChanges = withBackend("updateNotetypeTemplate") { b ->
        val nt = b.getNotetype(notetypeId)
        val templates = nt.templatesList.toMutableList()
        if (ord !in templates.indices) throw IndexOutOfBoundsException("Template ord $ord out of range")
        val old = templates[ord]
        val cfgBuilder = old.config.toBuilder()
        if (questionFormat != null) cfgBuilder.setQFormat(questionFormat)
        if (answerFormat != null) cfgBuilder.setAFormat(answerFormat)
        templates[ord] = old.toBuilder().setConfig(cfgBuilder.build()).build()
        val updated = nt.toBuilder().clearTemplates().addAllTemplates(templates).build()
        b.updateNotetype(updated)
    }

    // --- Deck Options & FSRS ---

    fun getDeckConfigsForUpdate(deckId: Long): DeckConfigsForUpdate = withBackend("getDeckConfigsForUpdate") { b ->
        b.getDeckConfigsForUpdate(deckId)
    }

    fun updateSimpleDeckOptions(
        deckId: Long,
        newPerDay: Int,
        reviewsPerDay: Int,
        learnSteps: List<Float>,
        relearnSteps: List<Float>,
        desiredRetention: Float,
        fsrsEnabled: Boolean
    ) = withBackend("updateSimpleDeckOptions") { b ->
        val state = b.getDeckConfigsForUpdate(deckId)
        val targetConfigId = state.currentDeck.configId
        val updatedConfigs = state.allConfigList.map { cwe ->
            val dc = cwe.config
            if (dc.id == targetConfigId) {
                val cfg = dc.config.toBuilder()
                    .setNewPerDay(newPerDay.coerceIn(0, 9999))
                    .setReviewsPerDay(reviewsPerDay.coerceIn(0, 9999))
                    .clearLearnSteps().addAllLearnSteps(learnSteps)
                    .clearRelearnSteps().addAllRelearnSteps(relearnSteps)
                    .setDesiredRetention(desiredRetention.coerceIn(0.70f, 0.99f))
                    .build()
                dc.toBuilder().setConfig(cfg).build()
            } else {
                dc
            }
        }
        b.updateDeckConfigs(
            deckId,
            updatedConfigs,
            emptyList(),
            UpdateDeckConfigsMode.UPDATE_DECK_CONFIGS_MODE_NORMAL,
            state.cardStateCustomizer,
            state.currentDeck.limits,
            state.newCardsIgnoreReviewLimit,
            fsrsEnabled,
            state.applyAllParentLimits,
            false,
            state.fsrsHealthCheck
        )
    }

    fun isFsrsEnabled(deckId: Long = 1L): Boolean = withBackend("isFsrsEnabled") { b ->
        b.getDeckConfigsForUpdate(deckId).fsrs
    }

    // --- Import / Export ---

    fun importApkg(path: String): ImportResponse = withBackend("importApkg") { b ->
        val options = ImportAnkiPackageOptions.newBuilder()
            .setMergeNotetypes(true)
            .setUpdateNotes(ImportAnkiPackageUpdateCondition.IMPORT_ANKI_PACKAGE_UPDATE_CONDITION_IF_NEWER)
            .setUpdateNotetypes(ImportAnkiPackageUpdateCondition.IMPORT_ANKI_PACKAGE_UPDATE_CONDITION_IF_NEWER)
            .setWithScheduling(true)
            .setWithDeckConfigs(true)
            .build()
        b.importAnkiPackage(path, options)
    }

    fun importColpkg(colpkgPath: String) = measured("importColpkg") {
        val b = getOrCreateBackendLocked()
        closeCollectionOnlyLocked()
        collectionOpened = false
        val colFile = getCollectionFile()
        val mediaFolder = getMediaDir()
        // Must match the media DB name Backend.openCollection() derives (collection.anki2 -> collection.media.db)
        val mediaDb = File(getCollectionDir(), "collection.media.db")
        try {
            b.importCollectionPackage(
                colFile.absolutePath,
                colpkgPath,
                mediaFolder.absolutePath,
                mediaDb.absolutePath
            )
        } finally {
            // Reopen whatever is on disk now (the imported collection, or the untouched old one on failure)
            b.openCollection(colFile.absolutePath)
            collectionOpened = true
        }
    }

    fun exportApkg(
        outPath: String,
        deckId: Long? = null,
        includeScheduling: Boolean = true,
        includeMedia: Boolean = true,
        legacy: Boolean = false
    ): Int = withBackend("exportApkg") { b ->
        val opts = ExportAnkiPackageOptions.newBuilder()
            .setWithScheduling(includeScheduling)
            .setWithDeckConfigs(true)
            .setWithMedia(includeMedia)
            .setLegacy(legacy)
            .build()
        val limit = if (deckId != null && deckId > 0) {
            ExportLimit.newBuilder().setDeckId(deckId).build()
        } else {
            ExportLimit.newBuilder().setWholeCollection(Empty.getDefaultInstance()).build()
        }
        b.exportAnkiPackage(outPath, opts, limit)
    }

    /**
     * Exports the whole collection as `.colpkg`. The backend closes the collection while exporting,
     * so it is reopened afterwards (also on failure).
     */
    fun exportColpkg(outPath: String, includeMedia: Boolean = true, legacy: Boolean = false) = measured("exportColpkg") {
        val b = ensureOpen()
        try {
            b.exportCollectionPackage(outPath, includeMedia, legacy)
        } finally {
            collectionOpened = false
            runCatching { b.closeCollection(false) }
            b.openCollection(getCollectionFile().absolutePath)
            collectionOpened = true
        }
    }

    /**
     * Writes a `.colpkg` backup (without media, like Anki's automatic backups) into [backupDir].
     * Anki also thins old backups in that folder by its daily/weekly/monthly limits.
     * Returns false if the backend decided no backup was needed.
     */
    fun createBackup(backupDir: File, force: Boolean = true): Boolean = withBackend("createBackup") { b ->
        backupDir.mkdirs()
        b.createBackup(backupDir.absolutePath, force, true)
    }

    /**
     * Copies the collection for a backup and leaves the slow part, compressing it into [folder], to the
     * backend's own thread. Unlike [exportColpkg] it keeps the collection open, so undo and a Today session go on.
     */
    internal fun startBackup(folder: File): Backend = withBackend("startBackup") {
        // After a failed backup the engine makes no other until the collection changes.
        check(it.createBackup(folder.absolutePath, true, false)) { "no change since the last attempt" }
        it
    }

    /** Waits for [startBackup] and throws if it failed. Never under the engine lock: grading goes on meanwhile. */
    internal fun finishBackup(started: Backend) = started.awaitBackupCompletion()

    /** End of the learning day, in seconds. */
    internal fun dayEnd(): Long = withBackend("schedTimingToday") {
        startDay(it)
        it.schedTimingToday().nextDayAt
    }

    /** When the collection last changed, in milliseconds. */
    internal fun changedAt(): Long = withBackend(DB_READ) {
        val query = """{"kind":"query","sql":"select mod from col","args":[],"first_row_only":false}"""
        it.runDbCommand(ByteString.copyFromUtf8(query)).toStringUtf8().filter(Char::isDigit).toLong()
    }

    fun importCsvUtf8(utf8Path: String, deckId: Long, notetypeId: Long): ImportResponse = withBackend("importCsvUtf8") { b ->
        val req = CsvMetadataRequest.newBuilder()
            .setPath(utf8Path)
            .setDeckId(deckId)
            .setNotetypeId(notetypeId)
            .setIsHtml(false)
            .build()
        val metadata: CsvMetadata = b.getCsvMetadata(req)
        b.importCsv(utf8Path, metadata)
    }

    // --- AnkiWeb Sync ---

    fun ankiWebLogin(username: String, password: String, endpoint: String = ""): SyncAuth = withBackend("ankiWebLogin") { b ->
        val req = SyncLoginRequest.newBuilder()
            .setUsername(username)
            .setPassword(password)
            .apply { if (endpoint.isNotBlank()) setEndpoint(endpoint) }
            .build()
        b.syncLogin(req)
    }

    fun ankiWebSyncCollection(auth: SyncAuth): SyncCollectionResponse = withBackend("ankiWebSyncCollection") { b ->
        b.syncCollection(auth, false)
    }

    /**
     * Full upload or download. [serverMediaUsn] is the `server_media_usn` from the preceding
     * normal sync, when there was one (lets the backend skip a needless media sync check).
     */
    fun ankiWebFullSync(auth: SyncAuth, upload: Boolean, serverMediaUsn: Int? = null) = measured("ankiWebFullSync") {
        val b = ensureOpen()
        val colFile = getCollectionFile()
        val req = FullUploadOrDownloadRequest.newBuilder()
            .setAuth(auth)
            .setUpload(upload)
            .apply { if (serverMediaUsn != null) setServerUsn(serverMediaUsn) }
            .build()
        try {
            b.fullUploadOrDownload(req)
        } finally {
            closeCollectionOnlyLocked()
            b.openCollection(colFile.absolutePath)
            collectionOpened = true
        }
    }

    fun ankiWebSyncStatus(auth: SyncAuth): SyncStatusResponse = withBackend("ankiWebSyncStatus") { it.syncStatus(auth) }

    /** Starts media sync; the backend runs it in the background (poll [mediaSyncStatus]). */
    fun ankiWebSyncMedia(auth: SyncAuth) = withBackend("ankiWebSyncMedia") { b ->
        b.syncMedia(auth)
    }

    // --- Lock-free calls: progress and abort must work while a long operation holds the engine lock ---

    private fun liveBackend(): Backend? = backend?.takeIf { it.isOpen() }

    /** Latest backend progress, or null if no backend exists yet. Never blocks on the engine lock. */
    fun latestProgress(): Progress? = liveBackend()?.let { b -> runCatching { b.latestProgress() }.getOrNull() }

    fun mediaSyncStatus(): MediaSyncStatusResponse? =
        liveBackend()?.let { b -> runCatching { b.mediaSyncStatus() }.getOrNull() }

    /**
     * Lock-free media sync status that propagates real backend/network/auth errors from Rust's
     * background media sync thread instead of swallowing them. Returns null only if no backend is live.
     */
    fun mediaSyncStatusOrThrow(): MediaSyncStatusResponse? =
        liveBackend()?.mediaSyncStatus()

    /**
     * Lock-free mtime fingerprint of `collection.media` and `collection.media.db` (plus `-wal` if present).
     * Returns null if the collection directory is not configured or neither file exists yet.
     */
    fun mediaFingerprint(): MediaFingerprint? {
        val dir = collectionDir ?: return null
        val mediaDir = canonicalMediaDir ?: File(dir, "collection.media")
        val mediaDb = File(dir, "collection.media.db")
        val mediaDbWal = File(dir, "collection.media.db-wal")
        val dirMtime = if (mediaDir.exists()) mediaDir.lastModified() else 0L
        val dbMtime = maxOf(
            if (mediaDb.exists()) mediaDb.lastModified() else 0L,
            if (mediaDbWal.exists()) mediaDbWal.lastModified() else 0L
        )
        if (dirMtime <= 0L && dbMtime <= 0L) return null
        return MediaFingerprint(dirMtime, dbMtime)
    }

    /** Asks only a running background media sync to stop, leaving collection sync untouched. */
    fun abortMediaSync() {
        val b = liveBackend() ?: return
        runCatching { b.abortMediaSync() }
    }

    /** Asks a running collection sync, media sync and any abortable operation to stop. */
    fun abortAll() {
        val b = liveBackend() ?: return
        runCatching { b.abortSync() }
        runCatching { b.abortMediaSync() }
        runCatching { b.setWantsAbort() }
    }

    // --- Official SvelteKit /_anki/<method> Raw Protobuf Dispatch ---

    /** Backend methods that only read progress or request an abort; they bypass the engine lock. */
    internal val LOCK_FREE_METHODS = setOf("latestProgress", "setWantsAbort", "abortSync", "abortMediaSync", "mediaSyncStatus")

    private val METHOD_NAME = Regex("^[a-z][A-Za-z0-9]{0,80}$")

    /**
     * Calls backend method `<methodName>Raw(byte[])` with a serialized request and returns the serialized
     * response. Throws [NoSuchMethodException] for unknown names and the backend's own exception
     * (unwrapped from reflection) on failure.
     */
    fun rawCall(methodName: String, body: ByteArray): ByteArray {
        if (!METHOD_NAME.matches(methodName)) throw NoSuchMethodException(methodName)
        if (methodName in LOCK_FREE_METHODS) {
            val live = liveBackend()
            if (live != null) return invokeRaw(live, methodName, body)
        }
        return withBackend(measuredMethod(methodName, body)) { b ->
            if (methodName == "getQueuedCards" || methodName == "answerCard") endToday(b)
            // Both begin with the read that starts a new day.
            if (methodName == "deckTree" || methodName == "schedTimingToday") startDay(b)
            invokeRaw(b, methodName, body).also {
                // This path refreshes the engine's clock itself.
                if (methodName == "setPreferences") rollover = readRollover()
            }
        }
    }

    private fun invokeRaw(b: Backend, methodName: String, body: ByteArray): ByteArray {
        val rawName = "${methodName}Raw"
        val method = rawMethodCache.computeIfAbsent(rawName) { name ->
            b.javaClass.getMethod(name, ByteArray::class.java)
        }
        try {
            return method.invoke(b, body) as ByteArray
        } catch (e: InvocationTargetException) {
            throw e.targetException ?: e
        }
    }
}
