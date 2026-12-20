package com.ggumtak.myamgi.update

import android.os.Looper
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.ggumtak.myamgi.host.UiBundle
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.BasicFileAttributes
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** Startup owns first admission. All ordinary requests are nonblocking and nonrecursive. */
internal class UiUpdateCoordinator(private val root: File, private val invalidate: () -> Unit = {}) {
    private val store = FailedUiStore(root)

    // Read only after admission. A broken floor blocks UI updates without disabling APK updates.
    fun floorLocked(): FailedUi? {
        store.installed()
        return store.failed()
    }

    private val target = File(root, "ui-ota")
    private val backup = File(root, "ui-ota-old")
    @Volatile var active: UiIdentity? = null
        private set

    fun selection(): UiBundle.Selection? = active?.let { UiBundle.Selection(it.version, it.sha256) }

    // A disposable stat index, never an authority for a different identity. Check every entry
    // (including the checksum manifest) on cold start, rehash only on a miss or a changed tree.
    private val receipt = File(root, "ota-install-stat-cache")

    private fun stats(dir: File, id: UiIdentity): String = buildString {
        appendLine(id.json())
        dir.walkTopDown().onFail { _, e -> throw e }.filter { it.isFile }
            .map { it.relativeTo(dir).invariantSeparatorsPath to it }
            .sortedBy { it.first }.forEach { (path, file) ->
                val attr = Files.readAttributes(file.toPath(), BasicFileAttributes::class.java)
                append(path.length).append(':').append(path).append(':').append(attr.fileKey())
                    .append(':').append(attr.size()).append(':').appendLine(attr.lastModifiedTime())
            }
    }

    private fun remember(dir: File, id: UiIdentity) {
        runCatching { receipt.writeText(stats(dir, id)) }
    }

    private fun inspect(dir: File, baseline: String, build: Int, failed: FailedUi?): UiIdentity? = runCatching {
        val file = File(dir, UiBundle.VERSION_FILE)
        if (file.length() !in 1..65536L) return null
        val meta = OtaUiUpdater.parseNewerVersion(file.readBytes(), baseline, failed, installed = true) ?: return null
        if (meta.minBuild > build) return null
        val known = runCatching { store.installed() }.getOrNull()
        if (known != null && known.version == meta.version && known.minBuild == meta.minBuild &&
            runCatching { receipt.length() in 1..4_194_304L && stats(dir, known) == receipt.readText() }.getOrDefault(false)) {
            return known
        }
        val id = UiIdentity(meta.version, UiBundle.validatedDigest(dir) ?: return null, "pro", meta.minBuild)
        if (known?.version == id.version && known != id) return null
        remember(dir, id)
        id
    }.getOrNull()

    private val started = AtomicBoolean()
    @Volatile private var reconciled = false

    val uiReconciled = CompletableDeferred<Unit>()

    // Blocking filesystem calls need not observe coroutine cancellation. Race only publication,
    // never the file operations. A late worker retains admission but cannot change the page.
    @Synchronized private fun publishStartup(selected: UiIdentity?) {
        if (uiReconciled.isCompleted) return
        active = selected
        uiReconciled.complete(Unit)
    }

    fun start(scope: CoroutineScope, build: Int, timeoutMs: Long = 8_000, builtIn: () -> String?) {
        if (!started.compareAndSet(false, true)) return
        runCatching {
            val deadline = scope.launch(Dispatchers.Default) {
                delay(timeoutMs)
                publishStartup(null)
            }
            scope.launch(Dispatchers.IO) { runStartup(build, builtIn) }.invokeOnCompletion {
                deadline.cancel()
                publishStartup(null)
            }
        }.onFailure { publishStartup(null) }
    }

    internal fun reconcile(builtIn: String?, build: Int) {
        if (started.compareAndSet(false, true)) runStartup(build) { builtIn }
    }

    private fun runStartup(build: Int, builtIn: () -> String?) {
        runCatching {
            checkWorker()
            admission.withLock {
                val selected = runCatching { reconcileLocked(builtIn(), build) }.getOrNull()
                reconciled = true
                publishStartup(selected)
            }
        }.onFailure { publishStartup(null) }
    }

    private fun reconcileLocked(builtIn: String?, build: Int): UiIdentity? {
        val failed = store.failed()
        val baseline = checkNotNull(builtIn)
        val current = inspect(target, baseline, build, failed)
        val selected = current ?: inspect(backup, baseline, build, failed)
        if (selected != null) {
            // Also migrates an APK 75 installation or repairs an interrupted identity write.
            if (runCatching { store.installed() }.getOrNull() != selected) store.recordInstalled(selected)
            if (current == null) {
                check(!target.exists() || target.deleteRecursively())
                check(backup.renameTo(target))
            }
        }
        // Staging has never been committed, even when its manifest happens to validate.
        File(root, "ui-ota-staging").deleteRecursively()
        File(root, "ui-ota.zip.part").delete()
        if (current != null) backup.deleteRecursively()
        invalidate()
        return selected
    }

    // A replacement WebView must not start between quarantine/rename and publication.
    // Network checks and downloads do not block it.
    @Volatile var switching = false
        private set

    fun installLocked(staging: File, validate: (String) -> UiIdentity) {
        var next: UiIdentity? = null
        val old = active
        try {
            UiBundle.install(staging, target, backup) { hash ->
                val id = validate(hash)
                check(!isBlocked(id.version, floorLocked()))
                store.recordInstalled(id)
                remember(staging, id)
                next = id
                switching = true
                active = null
            }
            active = checkNotNull(next)
        } catch (e: Exception) {
            if (next != null && old != null && target.isDirectory) {
                // A failed rename can leave either the original target or its backup.
                if (runCatching { store.recordInstalled(old) }.isSuccess) active = old
            }
            throw e
        } finally {
            switching = false
            invalidate()
        }
    }

    fun recover(expected: UiIdentity, safe: () -> Boolean = { true }): Boolean = tryExclusive {
        switching = true
        try {
            if (active != expected || store.installed() != expected ||
                isBlocked(expected.version, store.failed()) || !safe()) return@tryExclusive false
            store.quarantine(expected, System.currentTimeMillis())
            active = null
            invalidate()
            switching = false
            // Failure to unlink is harmless: selection and all future checks honor the durable floor.
            runCatching { target.deleteRecursively() }
            true
        } catch (_: Exception) {
            false
        } finally {
            switching = false
        }
    } == true

    val inProgress: Boolean get() = !reconciled || admission.isLocked

    private fun checkWorker() {
        check(Looper.myLooper()?.let { it === Looper.getMainLooper() } != true)
    }

    fun <T : Any> tryExclusive(work: () -> T): T? {
        checkWorker()
        if (!reconciled || admission.isHeldByCurrentThread || !admission.tryLock()) return null
        return try { work() } finally { admission.unlock() }
    }

    private companion object {
        val admission = ReentrantLock()
    }
}
