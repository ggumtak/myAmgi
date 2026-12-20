package com.ggumtak.myamgi.update

import com.ggumtak.myamgi.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Release layout: the Pro APK on `latest`, delta patches and OTA files on `update-files`. */
class UpdateInfoTest {

    private fun asset(name: String, size: Long) =
        """{"name": "$name", "size": $size, "browser_download_url": "https://example.com/$name"}"""

    private fun release(tag: String, vararg assets: String) =
        """{"tag_name": "$tag", "assets": [${assets.joinToString(",")}]}"""

    private val latestJson = release(
        "latest",
        asset("myAmgi-Pro-12.apk", 25_000_000),
        asset("myAmgi-Other-99.apk", 24_000_000)
    )

    private val updateFilesJson = release(
        "update-files",
        asset("myAmgi-Pro-12.from-11.patch", 150_000),
        asset("myAmgi-Pro-12.from-10.patch", 300_000),
        asset("myAmgi-Other-12.from-9.patch", 140_000),
        // Patch for another target build: ignored while latest announces 12.
        asset("myAmgi-Pro-11.from-10.patch", 100_000),
        asset("ota-manifest.json", 500),
        asset("ota__card__card-base.css", 900)
    )

    @Test fun cachedCurrentApkCannotSuppressCandidateRefresh() {
        val latest = UpdateInfo.Latest(95, "test", 1, emptyList())
        assertTrue(UpdateInfo.needsCheckBeforeApply(latest, 95, hasUi = false))
        assertTrue(UpdateInfo.needsCheckBeforeApply(null, 95, hasUi = false))
        assertTrue(!UpdateInfo.needsCheckBeforeApply(latest, 75, hasUi = false))
        assertTrue(!UpdateInfo.needsCheckBeforeApply(latest, 95, hasUi = true))
    }

    @Test
    fun releaseUrlsPointAtTheRightTags() {
        assertEquals(
            "https://api.github.com/repos/o/r/releases/tags/latest",
            UpdateInfo.releaseApiUrl(UpdateInfo.LATEST_TAG, "o/r")
        )
        assertEquals(
            "https://api.github.com/repos/o/r/releases/tags/update-files",
            UpdateInfo.releaseApiUrl(UpdateInfo.UPDATE_FILES_TAG, "o/r")
        )
        assertTrue(UpdateInfo.LATEST_URL.endsWith("/releases/tags/latest"))
        assertTrue(UpdateInfo.UPDATE_FILES_URL.endsWith("/releases/tags/update-files"))
        assertEquals(
            "https://github.com/o/r/releases/download/update-files/ota-manifest.json",
            UpdateInfo.downloadUrl(UpdateInfo.UPDATE_FILES_TAG, "ota-manifest.json", "o/r")
        )
    }

    @Test
    fun otaManifestIsReadFromUpdateFiles() {
        assertTrue(OtaAssetUpdater.manifestUrl().endsWith("/releases/download/update-files/ota-manifest.json"))
    }

    @Test
    fun uiDownloadsAndManifestChecksUseTheProChannel() {
        val base = "https://github.com/o/r/releases/download/update-files/"
        assertEquals(base + "ui-bundle.zip", OtaUiUpdater.bundleUrl("o/r"))
        assertEquals(base + "ui-version.json", OtaUiUpdater.versionUrl("o/r"))

        fun parse(flavor: String, current: String = "2.0.65") = OtaUiUpdater.parseNewerVersion(
            """{"version":"2.0.66","minBuild":65,"flavor":"$flavor","profileProtocol":2}""".toByteArray(), current
        )
        val accepted = parse(BuildConfig.FLAVOR_NAME)
        assertEquals("2.0.66", accepted?.version)
        assertEquals(65, accepted?.minBuild)
        assertNull(parse("unknown"))
        assertNull(parse(BuildConfig.FLAVOR_NAME, "2.0.66"))
        assertNull(parse(BuildConfig.FLAVOR_NAME, "2.0.100"))
        val legacy = OtaUiUpdater.parseNewerVersion("""{"version":"2.0.64"}""".toByteArray(), "2.0.63")
        assertNull(legacy)
        assertNull(OtaUiUpdater.parseNewerVersion(
            """{"version":"2.0.99","minBuild":65,"flavor":"${BuildConfig.FLAVOR_NAME}"}""".toByteArray(), "2.0.65"
        ))
    }

    @Test
    fun apkFromLatestAndPatchesFromUpdateFiles() {
        val pro = UpdateInfo.parse(latestJson, updateFilesJson)
        assertNotNull(pro)
        assertEquals(12, pro!!.build)
        assertEquals("https://example.com/myAmgi-Pro-12.apk", pro.url)
        assertEquals(listOf(11, 10), pro.patches.map { it.from })
        assertEquals("https://example.com/myAmgi-Pro-12.from-11.patch", UpdateInfo.patchFor(pro, 11)?.url)

        assertEquals("myAmgi-Pro-12.apk", UpdateInfo.fileName(pro.build))
    }

    @Test
    fun withoutPatchesTheFullApkIsUsed() {
        // Older installs read the APK from `latest` without consulting `update-files`.
        val pro = UpdateInfo.parse(latestJson)
        assertNotNull(pro)
        assertEquals(12, pro!!.build)
        assertTrue(pro.patches.isEmpty())
        assertNull(UpdateInfo.patchFor(pro, 11))

        // Unreadable update-files answer also means "no patch", never "no update".
        val broken = UpdateInfo.parse(latestJson, "not json")
        assertEquals(12, broken!!.build)
        assertTrue(broken.patches.isEmpty())
    }

    @Test
    fun patchesOnUpdateFilesAloneDoNotCreateAnUpdate() {
        // Publishing update-files before the APK must not announce build 12.
        val oldLatest = release("latest", asset("myAmgi-Pro-11.apk", 25_000_000))
        val pro = UpdateInfo.parse(oldLatest, updateFilesJson)
        assertEquals(11, pro!!.build)
        // Only patches that build the announced APK (11) are offered, never the ones for 12.
        assertEquals(listOf(10), pro.patches.map { it.from })
        assertNull(UpdateInfo.parse(updateFilesJson))
    }

    @Test
    fun legacyPatchesOnLatestAreStillAccepted() {
        val legacy = release(
            "latest",
            asset("myAmgi-Pro-12.apk", 25_000_000),
            asset("myAmgi-Pro-12.from-11.patch", 150_000)
        )
        assertEquals("https://example.com/myAmgi-Pro-12.from-11.patch",
            UpdateInfo.patchFor(UpdateInfo.parse(legacy)!!, 11)?.url)
        val pro = UpdateInfo.parse(legacy, updateFilesJson)
        assertEquals(listOf(11, 10), pro!!.patches.map { it.from })
    }
}
