package com.ggumtak.myamgi.update

import android.content.Context
import com.ggumtak.myamgi.BuildConfig
import com.ggumtak.myamgi.host.UiBundle
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream

/**
 * Checks and atomically installs the Pro Web UI OTA bundle
 * from the `update-files` GitHub release into `filesDir/ui-ota/`.
 */
object OtaUiUpdater {
    private const val MAX_BUNDLE_BYTES = 50L * 1024 * 1024

    /**
     * A remote UI bundle newer than the running one. When [needsNewerApp] is true its `minBuild` is
     * greater than this APK's build number: it must not be installed, an APK update comes first.
     */
    data class Available(
        val version: String,
        val sizeBytes: Long,
        val bundleUrl: String,
        val minBuild: Int = 0,
        val needsNewerApp: Boolean = false
    )

    internal data class ParsedVersionMeta(val version: String, val minBuild: Int)

    /** Shared OkHttpClient for OTA UI and asset updaters to avoid duplicate connection/thread pools. */
    internal val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    fun uiOtaDir(context: Context): File = File(context.applicationContext.filesDir, "ui-ota")

    fun versionUrl(repo: String = BuildConfig.GITHUB_REPO): String =
        UpdateInfo.downloadUrl(UpdateInfo.UPDATE_FILES_TAG, UiBundle.VERSION_FILE, repo)

    fun bundleUrl(repo: String = BuildConfig.GITHUB_REPO): String =
        UpdateInfo.downloadUrl(UpdateInfo.UPDATE_FILES_TAG, "ui-bundle.zip", repo)

    /** Used for both the remote announcement and the extracted ZIP, before replacing any files. */
    internal fun parseNewerVersion(
        bytes: ByteArray, currentUiVersion: String?, failed: FailedUi? = null, installed: Boolean = false
    ): ParsedVersionMeta? {
        if (bytes.size !in 1..65536) return null
        val obj = runCatching {
            Json.parseToJsonElement(bytes.toString(Charsets.UTF_8)).jsonObject
        }.getOrNull() ?: return null
        // APK 75 also admitted unlabelled Pro caches. New announcements and ZIPs must be explicit.
        if ((!installed && "flavor" !in obj) || !UiBundle.matchesFlavor(obj, BuildConfig.FLAVOR_NAME) ||
            !runCatching { UiBundle.compatible(obj) }.getOrDefault(false)) return null
        val version = (obj["version"] as? JsonPrimitive)?.contentOrNull?.trim()
            ?.takeIf { it.length <= 128 && it.matches(Regex("[0-9]+([.][0-9]+)*")) }
            ?: return null
        val baseline = currentUiVersion?.takeIf { it.isNotBlank() } ?: "0"
        if (isBlocked(version, failed) || UiBundle.compareVersions(version, baseline) <= 0) return null
        // Missing minBuild = 0; an unreadable value is treated as "needs a newer app" (fail safe).
        val minBuild = when (val raw = obj["minBuild"]) {
            null, is JsonNull -> 0
            is JsonPrimitive -> raw.contentOrNull?.trim()?.toIntOrNull() ?: Int.MAX_VALUE
            else -> Int.MAX_VALUE
        }
        return ParsedVersionMeta(version = version, minBuild = minBuild)
    }

    /**
     * Checks the matching manifest and ZIP on `update-files`.
     * Returns null if no newer UI bundle is available (including 404). A newer bundle whose `minBuild`
     * exceeds [nativeBuild] is returned with [Available.needsNewerApp] = true (never to be applied).
     */
    internal fun checkLocked(
        currentUiVersion: String?,
        failed: FailedUi?,
        repo: String = BuildConfig.GITHUB_REPO,
        nativeBuild: Int = BuildConfig.VERSION_CODE
    ): Available? {
        val versionReq = Request.Builder()
            .url(versionUrl(repo))
            .header("Accept", "application/json")
            .header("User-Agent", "myAmgi-Android/${BuildConfig.VERSION_CODE}")
            .build()

        val versionBytes = httpClient.newCall(versionReq).execute().use { resp ->
            if (!resp.isSuccessful) return null
            resp.peekBody(65537).bytes()
        }
        val meta = parseNewerVersion(versionBytes, currentUiVersion, failed) ?: return null
        val remoteVersion = meta.version
        val minBuild = meta.minBuild

        if (minBuild > nativeBuild) {
            return Available(
                version = remoteVersion,
                sizeBytes = 0L,
                bundleUrl = bundleUrl(repo),
                minBuild = minBuild,
                needsNewerApp = true
            )
        }

        val zipUrl = bundleUrl(repo)
        val headReq = Request.Builder()
            .url(zipUrl)
            .head()
            .header("User-Agent", "myAmgi-Android/${BuildConfig.VERSION_CODE}")
            .build()

        val sizeBytes = httpClient.newCall(headReq).execute().use { resp ->
            if (!resp.isSuccessful) return null
            resp.header("Content-Length")?.toLongOrNull() ?: (resp.body?.contentLength() ?: -1L)
        }

        return Available(
            version = remoteVersion,
            sizeBytes = sizeBytes.coerceAtLeast(0L),
            bundleUrl = zipUrl,
            minBuild = minBuild
        )
    }

    /**
     * Downloads the matching ZIP, validates paths, flavor and version, extracts into
     * `filesDir/ui-ota-staging`, and atomically swaps into `filesDir/ui-ota`.
     */
    internal fun applyLocked(
        coordinator: UiUpdateCoordinator,
        context: Context,
        currentUiVersion: () -> String?,
        expected: Available,
        onProgress: (Int) -> Unit = {}
    ): String {
        val app = context.applicationContext
        val filesDir = app.filesDir
        val partZip = File(filesDir, "ui-ota.zip.part")
        val stagingDir = File(filesDir, "ui-ota-staging")

        partZip.delete()
        check(!stagingDir.exists() || stagingDir.deleteRecursively()) { "화면 업데이트를 적용할 수 없습니다." }

        try {
            downloadZip(expected.bundleUrl, partZip, onProgress)
            extractZipSafely(partZip, stagingDir)

            val indexFile = File(stagingDir, "index.html")
            val versionFile = File(stagingDir, UiBundle.VERSION_FILE)
            require(indexFile.isFile && indexFile.length() > 0L) {
                "UI 번들에 index.html이 없습니다."
            }
            require(versionFile.isFile && versionFile.length() in 1..65536L) {
                "UI 번들에 ui-version.json이 없습니다."
            }

            coordinator.installLocked(stagingDir) { hash ->
                validateInstall(versionFile.readBytes(), currentUiVersion(),
                    coordinator.floorLocked(), expected, BuildConfig.VERSION_CODE, hash)
            }
            return expected.version
        } finally {
            partZip.delete()
            stagingDir.deleteRecursively()
        }
    }

    internal fun validateInstall(
        bytes: ByteArray, current: String?, failed: FailedUi?, expected: Available, build: Int, hash: String
    ): UiIdentity {
        val meta = parseNewerVersion(bytes, current, failed)
            ?: throw IllegalStateException("이 기기에 적용할 수 있는 새 화면이 아닙니다.")
        check(meta.version == expected.version && meta.minBuild == expected.minBuild) {
            "UI 번들 버전 불일치 (${meta.version} != ${expected.version})"
        }
        check(meta.minBuild <= build && !expected.needsNewerApp) {
            "이 화면 업데이트를 쓰려면 먼저 앱을 업데이트해야 합니다."
        }
        return UiIdentity(meta.version, hash, BuildConfig.FLAVOR_NAME, meta.minBuild)
    }

    private fun downloadZip(url: String, partFile: File, onProgress: (Int) -> Unit) {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", "myAmgi-Android/${BuildConfig.VERSION_CODE}")
            .build()

        httpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("UI 번들 다운로드 실패 (HTTP ${resp.code})")
            }
            val body = resp.body ?: throw IllegalStateException("UI 번들 응답이 비어 있습니다.")
            val total = body.contentLength()
            if (total > MAX_BUNDLE_BYTES) {
                throw IllegalStateException("UI 번들 크기가 허용 한도를 초과했습니다.")
            }

            var written = 0L
            var lastPct = -1
            body.byteStream().use { input ->
                partFile.outputStream().use { out ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        written += n
                        if (written > MAX_BUNDLE_BYTES) {
                            throw IllegalStateException("UI 번들 크기가 50MB를 초과했습니다.")
                        }
                        out.write(buf, 0, n)
                        if (total > 0L) {
                            val pct = ((written * 100L) / total).toInt().coerceIn(0, 100)
                            if (pct != lastPct) {
                                lastPct = pct
                                onProgress(pct)
                            }
                        }
                    }
                }
            }
            if (total > 0L && written != total) {
                throw IllegalStateException("UI 번들 다운로드가 완료되지 않았습니다.")
            }
        }
    }

    private fun extractZipSafely(zipFile: File, destDir: File) {
        destDir.mkdirs()
        val canonicalDest = destDir.canonicalFile
        val destPrefix = canonicalDest.path + File.separator
        var totalUncompressed = 0L

        ZipInputStream(zipFile.inputStream().buffered()).use { zis ->
            val buf = ByteArray(32 * 1024)
            while (true) {
                val entry = zis.nextEntry ?: break
                val rawName = entry.name.replace('\\', '/').trimStart('/')
                if (rawName.isEmpty() || rawName == "." || rawName == "./") {
                    zis.closeEntry()
                    continue
                }
                require(rawName.indexOf('\u0000') < 0) {
                    "잘못된 압축 경로입니다: ${entry.name}"
                }
                // Staging dir starts empty and ZipInputStream creates only regular files/dirs,
                // so lexical normalization against canonicalDest prevents Zip Slip without per-entry realpath().
                val outFile = File(canonicalDest, rawName).normalize()
                if (outFile == canonicalDest && entry.isDirectory) {
                    zis.closeEntry()
                    continue
                }
                require(outFile.path.startsWith(destPrefix)) {
                    "잘못된 압축 경로입니다: ${entry.name}"
                }
                if (entry.isDirectory) {
                    outFile.mkdirs()
                } else {
                    outFile.parentFile?.mkdirs()
                    outFile.outputStream().use { out ->
                        while (true) {
                            val n = zis.read(buf)
                            if (n < 0) break
                            totalUncompressed += n
                            if (totalUncompressed > MAX_BUNDLE_BYTES * 2) {
                                throw IllegalStateException("압축 해제 크기가 허용 한도를 초과했습니다.")
                            }
                            out.write(buf, 0, n)
                        }
                    }
                }
                zis.closeEntry()
            }
        }
    }
}
