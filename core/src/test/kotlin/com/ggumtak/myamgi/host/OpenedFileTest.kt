package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.io.InputStream

/** A file another app opened: what the UI is told, and which copies stay behind. */
class OpenedFileTest {
    @get:Rule val tmp = TemporaryFolder()
    private lateinit var server: HostServer
    private lateinit var api: HostApi

    @Before
    fun setUp() {
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        val ui = tmp.newFolder("ui").apply { File(this, "index.html").writeText("<title>ui</title>") }
        val dataDir = tmp.newFolder("data")
        val platform = object : Platform {
            override fun info() = PlatformInfo("desktop", "test", 0, "test", "test")
        }
        server = HostServer(
            uiBuiltIn = DirAssetSource(ui), uiOtaDir = File(dataDir, "ota"), ankiAssets = DirAssetSource(ui),
            dataDir = dataDir, platform = platform, token = "t", collectionDir = File(dataDir, "collection")
        ).start()
        api = server.api
    }

    @After
    fun tearDown() {
        server.stop()
        AnkiEngine.closeAll()
    }

    private fun copies() = api.uploadDir.listFiles().orEmpty().toList()

    /** The next [n] events a page connected before [run] gets. */
    private fun events(run: () -> Unit): List<Pair<String, JsonObject>> {
        val stream = server.events.subscribe()
        run()
        val buffer = ByteArray(64 * 1024)
        val text = StringBuilder()
        server.events.publish("end", JsonObject(emptyMap()))
        while (!text.contains("event: end")) text.append(String(buffer, 0, stream.read(buffer), Charsets.UTF_8))
        stream.close()
        return Regex("event: (\\S+)\ndata: (.*)\n").findAll(text)
            .map { it.groupValues[1] to Json.parseToJsonElement(it.groupValues[2]).jsonObject }
            .filter { it.first != "end" }.toList()
    }

    @Test
    fun tellsThePageOnlyPathAndNameAndTheHostClassifiesIt() {
        val all = events { api.opened.receive("받은 덱.apkg", 3) { "abc".byteInputStream() } }
        assertEquals(listOf("start", "done"), all.filter { it.first == "progress" }.map { it.second.str("phase") })
        val (name, event) = all.last()
        assertEquals("open-file", name)
        // web/src/__tests__/openedFile.test.tsx opens the import page from exactly this.
        assertEquals(setOf("path", "name"), event.keys)
        assertEquals("받은 덱.apkg", event.str("name"))
        assertEquals("abc", File(event.str("path")!!).readText())
        val answer = api.importFile(event)
        assertEquals("apkg", answer.str("kind"))
        assertTrue(answer.str("route")!!.startsWith("/import-anki-package/"))
    }

    @Test
    fun aPageThatConnectsLaterGetsTheFileUntilItTookIt() {
        api.opened.receive("a.apkg", 0) { "a".byteInputStream() }
        val event = api.opened.event()
        assertNotNull(event)
        assertTrue(api.opened.busy)
        api.importFile(event!!)
        assertNull(api.opened.event())
        assertFalse(api.opened.busy)
        assertEquals("the import page still needs the copy", 1, copies().size)
        api.call("import.discard", jsonOf("path" to event.str("path")))
        assertTrue(copies().isEmpty())
    }

    @Test
    fun onlyTheNewestOfTwoUntakenFilesStays() {
        for (name in listOf("a.apkg", "b.apkg")) api.opened.receive(name, 0) { name.byteInputStream() }
        assertEquals("b.apkg", api.opened.event()!!.str("name"))
        assertEquals(listOf("b.apkg"), copies().map { it.readText() })
    }

    @Test
    fun theFileOpenedLastWinsWhicheverCopyEndsFirst() {
        api.opened.receive("slow.apkg", 0) {
            assertTrue(api.opened.busy)
            api.opened.receive("quick.apkg", 0) { "quick".byteInputStream() }
            "slow".byteInputStream()
        }
        assertEquals("quick.apkg", api.opened.event()!!.str("name"))
        assertEquals(listOf("quick"), copies().map { it.readText() })
        val first = api.opened.nextTurn()
        api.opened.receive("last.apkg", 0) { "last".byteInputStream() }
        api.opened.receive("first.apkg", 0, first) { "first".byteInputStream() }
        assertEquals("last.apkg", api.opened.event()!!.str("name"))
    }

    @Test
    fun refusesOtherFilesWithoutCopyingThem() {
        val refused = assertThrows(HostError::class.java) {
            api.opened.receive("film.mp4", 1) { error("must not be read") }
        }
        assertEquals("unsupported-type", refused.detail)
        assertFalse(api.opened.busy)
    }

    @Test
    fun aRunningImportKeepsItsFile() {
        api.opened.receive("a.csv", 0) { "a".byteInputStream() }
        val path = api.opened.event()!!.str("path")!!
        api.startImport(path)
        api.call("import.discard", jsonOf("path" to path))
        assertTrue(File(path).exists())
        api.endImport(path)
        api.call("import.discard", jsonOf("path" to path))
        assertFalse(File(path).exists())
    }

    @Test
    fun reportsProgressOfALongCopy() {
        var left = 5
        val slow = object : InputStream() {
            override fun read() = error("unused")
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (left-- == 0) return -1
                Thread.sleep(5)
                return 1000
            }
        }
        val told = events { OpenedFile(api, tellEveryMs = 1).receive("a.apkg", 5000) { slow } }
            .map { it.second }.filter { it.str("phase") == "running" }
        assertEquals(listOf(1000L, 2000L, 3000L, 4000L, 5000L), told.map { it.long("transferred") })
        assertTrue(told.all { it.str("op") == "open-file" && it.long("total") == 5000L && it.str("text") == "a.apkg" })
    }

    @Test
    fun refusesAFileThatDoesNotFitAndLeavesNothingBehind() {
        val gib = 1024L * 1024 * 1024
        var opened = false
        val full = assertThrows(HostError::class.java) {
            OpenedFile(api, usable = { gib / 2 }).receive("a.apkg", gib) { opened = true; null }
        }
        assertEquals(507, full.status)
        assertTrue(full.message, full.message.contains("1.1GB가 필요하지만 현재 512MB만"))
        assertFalse(opened)
        for (open in listOf<() -> InputStream?>({ null }, { throw SecurityException("revoked") }, {
            object : InputStream() {
                private var n = 0
                override fun read() = if (n++ < 10) 1 else throw IOException("gone")
            }
        })) {
            val told = events {
                val failed = assertThrows(HostError::class.java) { api.opened.receive("a.apkg", 0, open = open) }
                assertEquals("open-read", failed.detail)
            }
            assertEquals("error", told.last().second.str("phase"))
        }
        assertTrue(copies().isEmpty())
        assertNull(api.opened.event())
    }

    @Test
    fun aRefusedImportKeepsItsFile() {
        AnkiEngine.ensureOpen()
        api.opened.receive("a.apkg", 0) { "not a package".byteInputStream() }
        val file = copies().single()
        val request = anki.import_export.ImportAnkiPackageRequest.newBuilder().setPackagePath(file.absolutePath).build().toByteArray()
        val http = TestHttp(server.port).apply { cookie = "${HostServer.COOKIE}=t" }
        assertNotNull(api.ifIdle { assertEquals(409, http.post("/_anki/importAnkiPackage", request).status) })
        assertTrue("it can be tried again", file.exists())
        assertEquals(500, http.post("/_anki/importAnkiPackage", request).status)
        assertFalse("done with it once it ran", file.exists())
    }

    @Test
    fun progressIsAnsweredWhileTheCollectionIsHeld() {
        AnkiEngine.ensureOpen()
        val http = TestHttp(server.port).apply { cookie = "${HostServer.COOKIE}=t" }
        assertNotNull(api.ifIdle {
            assertEquals(200, http.post("/_anki/latestProgress", byteArrayOf()).status)
            assertEquals(409, http.post("/_anki/getDeckNames", byteArrayOf()).status)
        })
    }

    @Test
    fun discardStaysInsideTheUploadFolder() {
        val other = File(api.dataDir, "prefs.json").apply { writeText("{}") }
        api.call("import.discard", jsonOf("path" to other.absolutePath))
        assertTrue(other.exists())
    }
}
