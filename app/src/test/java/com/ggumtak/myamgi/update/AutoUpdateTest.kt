package com.ggumtak.myamgi.update

import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Parcelable
import com.ggumtak.myamgi.engine.AnkiEngine
import com.ggumtak.myamgi.host.AssetSource
import com.ggumtak.myamgi.host.HostServer
import com.ggumtak.myamgi.host.Platform
import com.ggumtak.myamgi.host.PlatformInfo
import com.ggumtak.myamgi.update.AutoUpdate.Record
import com.ggumtak.myamgi.update.AutoUpdate.Step
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.lang.reflect.Proxy
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.io.path.createTempDirectory

class AutoUpdateTest {
    private fun step(latest: Int = 100, record: Record = Record(), downloaded: Boolean = true, sdk: Int = 31) =
        AutoUpdate.step(latest, 99, record, downloaded, sdk)

    @Test fun installsOnlyANewerDownloadedVersion() {
        assertEquals(Step.INSTALL, step())
        assertEquals(Step.DOWNLOAD, step(downloaded = false))
        assertEquals(Step.NOTHING, step(latest = 99))
        assertEquals("never back", Step.NOTHING, step(latest = 98, downloaded = false))
    }

    @Test fun olderAndroidDownloadsAheadAndLeavesTheTap() {
        for (sdk in 26..30) {
            assertEquals(Step.DOWNLOAD, step(downloaded = false, sdk = sdk))
            assertEquals(Step.NOTHING, step(sdk = sdk))
        }
        for (sdk in 31..36) assertEquals(Step.INSTALL, step(sdk = sdk))
    }

    @Test fun aVersionThatDidNotWorkIsLeftToTheBanner() {
        var record = Record()
        repeat(AutoUpdate.TRIES) {
            assertNotEquals(Step.NOTHING, step(record = record, downloaded = false))
            record = AutoUpdate.tried(record, 100)
        }
        assertEquals(Step.NOTHING, step(record = record))
        assertEquals(Step.NOTHING, step(record = record, downloaded = false))
        assertEquals(Step.NOTHING, step(record = Record(100, 1, refused = true)))
        // The next version starts over.
        assertEquals(Step.INSTALL, step(latest = 101, record = Record(100, 3, refused = true)))
        assertEquals(Record(101, 1), AutoUpdate.tried(Record(100, 3, refused = true), 101))
    }

    @Test fun keepsTheDownloadWhenAndroidWantsATap() {
        assertFalse(AutoUpdate.spent(PackageInstaller.STATUS_PENDING_USER_ACTION))
        assertFalse(AutoUpdate.spent(PackageInstaller.STATUS_FAILURE_ABORTED))
        assertTrue(AutoUpdate.spent(PackageInstaller.STATUS_SUCCESS))
        assertTrue(AutoUpdate.spent(PackageInstaller.STATUS_FAILURE_INVALID))
    }

    // The local JVM has no installer and no window. Check the wiring in the source.
    private fun source(path: String) = File("src/main/java/com/ggumtak/myamgi/$path").readText().replace("\r\n", "\n")

    /** Settings kept in memory, and what was asked of Android. The stubs of the local JVM do nothing. */
    private class Phone : ContextWrapper(null) {
        val kept = mutableMapOf<String, Any?>()
        var opened = 0
        var installer = 0
        private val editor: SharedPreferences.Editor = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) { me, method, args ->
            when (method.name) {
                "commit" -> true
                "apply" -> null
                "clear" -> { kept.clear(); me }
                "remove" -> { kept.remove(args[0]); me }
                else -> { kept[args[0] as String] = args[1]; me }
            }
        } as SharedPreferences.Editor
        private val prefs = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, args ->
            if (method.name == "edit") editor else kept.getOrDefault(args[0] as String, args[1])
        } as SharedPreferences
        override fun getApplicationContext(): Context = this
        override fun getSharedPreferences(name: String?, mode: Int) = prefs
        override fun getPackageManager(): PackageManager? { installer++; return null }
        override fun startActivity(intent: Intent?) { opened++ }
    }

    private fun answer(status: Int, auto: Boolean) = object : Intent() {
        override fun getIntExtra(name: String?, defaultValue: Int) = if (name == PackageInstaller.EXTRA_STATUS) status else 7
        override fun getBooleanExtra(name: String?, defaultValue: Boolean) = auto
        @Deprecated("Deprecated in Java")
        @Suppress("UNCHECKED_CAST")
        override fun <T : Parcelable?> getParcelableExtra(name: String?): T = object : Intent() {
            override fun addFlags(flags: Int) = this
        } as T
    }

    @Test fun androidWantingATapOpensNothingAndIsRemembered() {
        val phone = Phone()
        AutoUpdate.attempt(phone, 100, { false }) { count ->
            count()
            phone.kept["installing"] = 100
            val done = CountDownLatch(1)
            AutoUpdate.waiting = done
            UpdateReceiver().onReceive(phone, answer(PackageInstaller.STATUS_PENDING_USER_ACTION, auto = true))
            assertEquals("the locks are given back", 0L, done.count)
        }
        AutoUpdate.waiting = null
        assertEquals(0, phone.opened)
        assertEquals("the session is given up", 1, phone.installer)
        assertEquals(Record(100, 1, refused = true), AutoUpdate.record(phone))
        assertFalse("nothing to tell about", "installing" in phone.kept)
        assertEquals(Step.NOTHING, step(record = AutoUpdate.record(phone)))

        // The same answer to a tap on the banner opens Android's question.
        UpdateReceiver().onReceive(phone, answer(PackageInstaller.STATUS_PENDING_USER_ACTION, auto = false))
        assertEquals(1, phone.opened)
    }

    @Test fun onlyATryThatWasNotInterruptedCounts() {
        val phone = Phone()
        var back = false
        fun tries(work: () -> Unit): Int {
            back = false
            AutoUpdate.attempt(phone, 100, { back }) { count -> count(); count(); work() }
            return AutoUpdate.record(phone).tries
        }
        assertEquals("a download that somebody interrupted", 0, tries { back = true })
        assertEquals("an install that was taken back", 0, tries {
            back = true
            AutoUpdate.finished(phone, PackageInstaller.STATUS_FAILURE_ABORTED, 7)
        })
        assertEquals("a download that failed", 1, tries {})
        assertEquals("Android had answered before", 2, tries {
            AutoUpdate.finished(phone, PackageInstaller.STATUS_FAILURE_INVALID, 7)
            back = true
        })
        AutoUpdate.attempt(phone, 101, { true }) { count ->
            count()
            assertEquals("kept if the process ends here", Record(101, 1), AutoUpdate.record(phone))
        }
        assertEquals(Record(101, 0, stops = 1), AutoUpdate.record(phone))
        // Android's wish for a tap stays, also when somebody comes back at that moment.
        AutoUpdate.attempt(phone, 101, { true }) { count ->
            count()
            AutoUpdate.finished(phone, PackageInstaller.STATUS_PENDING_USER_ACTION, 7)
            AutoUpdate.finished(phone, PackageInstaller.STATUS_FAILURE_ABORTED, 7)
        }
        assertTrue(AutoUpdate.record(phone).refused)
        // A phone that never lets a download finish does not start it over every night for good.
        var nights = 0
        while (step(latest = 102, record = AutoUpdate.record(phone), downloaded = false) == Step.DOWNLOAD && nights < 50) {
            AutoUpdate.attempt(phone, 102, { true }) { count -> count() }
            nights++
        }
        assertEquals(AutoUpdate.STOPS + AutoUpdate.TRIES, nights)
    }

    @Test fun theHoldEndsWithAnAnswerWhenTakenBackOrInTheEnd() {
        fun seconds(work: () -> Unit) = System.nanoTime().let { work(); (System.nanoTime() - it) / 1_000_000_000L }
        var asked = 0
        val answered = CountDownLatch(1).apply { countDown() }
        assertEquals(0, seconds { AutoUpdate.hold(answered, { true }, { asked++; false }) })
        assertEquals(0, asked)
        assertEquals("somebody came back", 1, seconds { AutoUpdate.hold(CountDownLatch(1), { true }, { true }) })
        // An install that has begun cannot be taken back, so nothing may be written yet.
        assertEquals(2, seconds { AutoUpdate.hold(CountDownLatch(1), { true }, { asked++; false }, seconds = 2) })
        assertEquals(3, asked)
    }

    @Test fun theLocksComeBackWhenAndroidNeverAnswers() {
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        AnkiEngine.closeAll()
        val dir = createTempDirectory().toFile()
        val none = object : AssetSource {
            override fun open(path: String) = null
        }
        val platform = object : Platform { override fun info() = PlatformInfo("desktop", "1", 1, "desktop", "junit") }
        val server = HostServer(none, null, none, dir, platform, collectionDir = File(dir, "collection"))
        try {
            AnkiEngine.ensureOpen()
            lateinit var other: CompletableFuture<Long>
            assertTrue(server.api.ifIdle {
                other = CompletableFuture.supplyAsync({ AnkiEngine.createDeck("another app") }, { Thread(it).start() })
                AutoUpdate.hold(CountDownLatch(1), { false }, { false }, seconds = 1)
                assertFalse(other.isDone)
                true
            } == true)
            assertTrue(other.get(5, TimeUnit.SECONDS) > 0)
            assertFalse(server.api.collectionExclusive)
            server.api.call("prefs.set", JsonObject(mapOf("a" to JsonPrimitive(1))))
        } finally {
            server.stop()
            AnkiEngine.closeAll()
            dir.deleteRecursively()
        }
    }

    @Test fun commitsOnlyWhileNothingCanBegin() {
        assertTrue("val back = { stopped() || inFront() }" in source("update/AutoUpdate.kt"))
        // Android holds the Do Not Disturb service of this app at FOREGROUND_SERVICE all the time.
        assertTrue(Regex("""<= ActivityManager\.RunningAppProcessInfo\.IMPORTANCE_FOREGROUND\s""") in source("update/AutoUpdate.kt"))
        val install = source("update/AutoUpdate.kt").substringAfter("private fun install(").substringBefore("\n    }")
        var at = -1
        for (next in listOf("unused(app)", "api.ifIdle", "AppUpdater.stage(", "tryExclusive", "api.ifIdle", "installing = true",
            "unused(app)", "count()", "!back()", "AppUpdater.send(", "hold(done, back")) {
            at = install.indexOf(next, at + 1)
            assertTrue(next, at >= 0)
        }
    }

    @Test fun anOpenAppOrAFileOnItsWayIsInUse() {
        val ask = source("ui/MainActivity.kt").substringAfter("fun askUnused(").substringBefore("\n    }")
        for (use in listOf("foreground", "pendingFileCallback", "pendingDownloadUrl", "pendingFocusAccess", "copying"))
            assertTrue(use, use in ask.substringBefore("return answer(false)"))
        // Its copy outlives the activity, so it is asked before the screens are.
        val unused = source("update/AutoUpdate.kt").substringAfter("private fun unused(").substringBefore("activeActivity()")
        assertTrue("opened?.busy == true) return false" in unused)
    }
}
