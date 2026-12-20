package com.ggumtak.myamgi.update

import android.os.Looper
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/** One gate even across activity/server recreation. No waiting and no recursive acquisition. */
internal class UiUpdateCoordinator(private val root: File) {
    private val store = FailedUiStore(root)

    // Read only after admission. A broken floor blocks UI updates without disabling APK updates.
    fun floorLocked(): FailedUi? {
        store.installed()
        return store.failed()
    }

    fun recordLocked(id: UiIdentity) = store.recordInstalled(id)

    fun <T : Any> tryExclusive(work: () -> T): T? {
        check(Looper.myLooper()?.let { it === Looper.getMainLooper() } != true)
        if (!admitted.compareAndSet(false, true)) return null
        return try { work() } finally { admitted.set(false) }
    }

    private companion object {
        val admitted = AtomicBoolean()
    }
}
