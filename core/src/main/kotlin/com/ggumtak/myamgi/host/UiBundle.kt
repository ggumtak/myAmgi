package com.ggumtak.myamgi.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/**
 * The myAmgi UI bundle: an OTA directory (used only when its `ui-version.json` is valid, newer than the
 * built-in bundle's, does not need a newer native shell, and it has `index.html`) layered over the
 * built-in bundle. Android checks the flavor on every newly discovered OTA, including caches from older APKs.
 *
 * `ui-version.json` = `{"version": "<dotted numbers>" | <number>, "minBuild": <native build>, "flavor": "pro", "profileProtocol": 2}` at the
 * bundle root. `minBuild` is the smallest native build number (APK `versionCode`) the bundle works
 * with; missing means 0.
 *
 * @param nativeBuild the running shell's build number; an OTA bundle with a larger `minBuild` is not
 *   activated. The desktop host passes [Int.MAX_VALUE] (no check).
 * @param flavor Android APK flavor. Null for the desktop/development host.
 */
class UiBundle(
    private val builtIn: AssetSource,
    private val otaDir: File?,
    private val nativeBuild: Int = Int.MAX_VALUE,
    private val flavor: String? = null,
    private val requireProtocol: Boolean = false,
    private val managedOta: ManagedOta? = null
) {
    /** Android publishes only a fully verified, compatible, non-quarantined installation. */
    data class Selection(val version: String, val digest: String)

    interface ManagedOta : AssetSource {
        fun selection(): Selection?
        fun beginDocument()
    }

    private data class OtaState(val exists: Boolean, val stamp: String, val active: Boolean, val version: String?)

    private val guarded by lazy {
        requireProtocol || runCatching {
            builtIn.open(VERSION_FILE)?.bufferedReader()?.use {
                compatible(Json.parseToJsonElement(it.readText()).jsonObject)
            } == true
        }.getOrDefault(false)
    }
    private val otaSource = otaDir?.let { DirAssetSource(it) }

    @Volatile
    private var otaCache: OtaState? = null

    val builtInVersion: String? by lazy(LazyThreadSafetyMode.PUBLICATION) {
        runCatching { builtIn.open(VERSION_FILE)?.use { parseVersion(it) } }.getOrNull()
    }

    @Synchronized
    private fun resolveOta(): OtaState {
        val dir = otaDir ?: return INACTIVE_OTA
        managedOta?.let { ota ->
            val current = ota.selection() ?: return INACTIVE_OTA
            return OtaState(true, current.digest, true, current.version)
        }
        val vf = File(dir, VERSION_FILE)
        val indexFile = File(dir, "index.html")
        val exists = vf.isFile && indexFile.isFile
        if (!exists) {
            otaCache?.let { if (!it.exists) return it }
            otaCache = INACTIVE_OTA
            return INACTIVE_OTA
        }
        val stamp = vf.lastModified() xor (vf.length() * 31L) xor (indexFile.lastModified() * 17L) xor
            (File(dir, CHECKS).lastModified() * 13L)
        otaCache?.let { if (it.exists && it.stamp == stamp.toString()) return it }
        val parsed = runCatching {
            val obj = Json.parseToJsonElement(vf.readText(Charsets.UTF_8)).jsonObject
            if (flavor != null && !matchesFlavor(obj, flavor)) return@runCatching null
            if (guarded && (!compatible(obj) || !complete(dir))) return@runCatching null
            extractVersion(obj) to extractMinBuild(obj)
        }.getOrNull()
        val ota = parsed?.first
        val minBuild = parsed?.second ?: Int.MAX_VALUE
        val active = ota != null && minBuild <= nativeBuild &&
            (builtInVersion == null || compareVersions(ota, builtInVersion!!) > 0)
        val state = OtaState(exists = true, stamp = stamp.toString(), active = active, version = if (active) ota else null)
        otaCache = state
        return state
    }

    /** True when the OTA directory should be used. Re-evaluated when its version file changes. */
    fun otaActive(): Boolean = resolveOta().active

    fun version(): String? = resolveOta().let { if (it.active) it.version else builtInVersion }

    internal fun cacheStamp(): String {
        val ota = resolveOta()
        return if (ota.active) "ota:${ota.stamp}:${ota.version}" else "builtin:${builtInVersion.orEmpty()}"
    }

    fun hasIndex(): Boolean = otaActive() || builtIn.open("index.html")?.also { it.close() } != null

    fun open(path: String): InputStream? {
        if (managedOta != null) return managedOta.open(path) ?: builtIn.open(path)
        if (otaActive()) otaSource?.open(path)?.let { return it }
        return builtIn.open(path)
    }

    companion object {
        const val VERSION_FILE = "ui-version.json"
        const val PROFILE_PROTOCOL = 2
        const val CHECKS = "ui-checks.json"

        fun compatible(metadata: JsonObject): Boolean =
            metadata["profileProtocol"] == JsonPrimitive(PROFILE_PROTOCOL) &&
                extractMinBuild(metadata) >= 65

        // Check the files that will actually be served, including lazy imports and public assets.
        // A partially copied directory must never shadow the APK.
        fun complete(dir: File): Boolean = validatedDigest(dir) != null

        /** One pass over the files. Frame sorted UTF-8 paths and their verified binary hashes. */
        fun validatedDigest(dir: File): String? = runCatching {
            val manifest = File(dir, CHECKS)
            require(manifest.length() in 1..1_048_576L)
            val hashes = Json.parseToJsonElement(manifest.readText()).jsonObject
            val files = dir.walkTopDown().filter { it.isFile && it != manifest }
                .associateBy { it.relativeTo(dir).invariantSeparatorsPath }
            require(hashes.keys == files.keys && "index.html" in files && VERSION_FILE in files &&
                "card-frame.html" in files && files.getValue("index.html").length() > 0)
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(32768)
            val identity = MessageDigest.getInstance("SHA-256")
            fun frame(bytes: ByteArray) {
                identity.update(java.nio.ByteBuffer.allocate(4).putInt(bytes.size).array())
                identity.update(bytes)
            }
            files.toSortedMap().forEach { (name, file) ->
                file.inputStream().use { stream ->
                    while (true) {
                        val n = stream.read(buffer)
                        if (n < 0) break
                        digest.update(buffer, 0, n)
                    }
                }
                val hash = digest.digest()
                require(hashes[name] == JsonPrimitive(java.math.BigInteger(1, hash).toString(16).padStart(64, '0')))
                frame(name.toByteArray())
                frame(hash)
            }
            java.math.BigInteger(1, identity.digest()).toString(16).padStart(64, '0')
        }.getOrNull()

        /** All paths are siblings. There is no copy into a live directory on rename failure. */
        fun install(staging: File, target: File, previous: File, beforeSwap: (String) -> Unit = {}) {
            val hash = checkNotNull(validatedDigest(staging)) { "화면 업데이트 파일이 손상되었습니다." }
            beforeSwap(hash)
            swap(staging, target, previous)
            previous.deleteRecursively()
        }

        /** Android keeps the previous directory available to the open document. */
        fun swap(staging: File, target: File, previous: File) {
            check(!previous.exists() || previous.deleteRecursively())
            check(!target.exists() || target.renameTo(previous))
            if (!staging.renameTo(target)) {
                previous.renameTo(target)
                error("화면 업데이트를 적용할 수 없습니다.")
            }
        }

        private val INACTIVE_OTA = OtaState(exists = false, stamp = "", active = false, version = null)
        private val NON_DIGITS = Regex("\\D+")

        /** An unlabelled legacy cache can only be used by Pro. */
        fun matchesFlavor(obj: JsonObject, flavor: String): Boolean =
            if ("flavor" !in obj) flavor == "pro" else obj["flavor"] == JsonPrimitive(flavor)

        private fun extractVersion(obj: JsonObject): String? {
            val v = (obj["version"] as? JsonPrimitive)?.contentOrNull?.trim()
            return v?.takeIf { it.isNotEmpty() && it.any(Char::isDigit) }
        }

        private fun extractMinBuild(obj: JsonObject): Int {
            val raw = obj["minBuild"] ?: return 0
            if (raw is JsonNull) return 0
            val prim = raw as? JsonPrimitive ?: throw IllegalArgumentException("minBuild is not a number")
            return prim.contentOrNull?.trim()?.toIntOrNull()
                ?: throw IllegalArgumentException("minBuild is not an integer: $prim")
        }

        fun parseVersion(input: InputStream): String? =
            extractVersion(Json.parseToJsonElement(input.readBytes().toString(Charsets.UTF_8)).jsonObject)

        /** `minBuild` of a `ui-version.json`; 0 when absent. Throws on malformed JSON or a non-integer value. */
        fun parseMinBuild(input: InputStream): Int =
            extractMinBuild(Json.parseToJsonElement(input.readBytes().toString(Charsets.UTF_8)).jsonObject)

        /** Compares dotted numeric versions ("1.2.10" > "1.2.9"); non-digits separate parts. */
        fun compareVersions(a: String, b: String): Int {
            val pa = a.split(NON_DIGITS).filter { it.isNotEmpty() }.map { it.toBigInteger() }
            val pb = b.split(NON_DIGITS).filter { it.isNotEmpty() }.map { it.toBigInteger() }
            for (i in 0 until maxOf(pa.size, pb.size)) {
                val c = (pa.getOrNull(i) ?: java.math.BigInteger.ZERO).compareTo(pb.getOrNull(i) ?: java.math.BigInteger.ZERO)
                if (c != 0) return c
            }
            return 0
        }

        /** Shown when no UI bundle is installed (development host without `--ui-dir`). */
        val PLACEHOLDER_HTML = """
            <!doctype html>
            <html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <title>myAmgi</title>
            <style>body{font-family:system-ui,"Noto Sans KR",sans-serif;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.6}
            a{display:block;margin:6px 0}</style></head>
            <body><h1>myAmgi 호스트</h1>
            <p>UI 번들이 설치되어 있지 않습니다. 개발 중이라면 <code>--ui-dir web/dist</code> 로 실행하세요.</p>
            <p>엔진이 제공하는 Anki 공식 화면:</p>
            <a href="/deck-options/1">덱 옵션</a><a href="/graphs">통계</a><a href="/congrats">축하 화면</a>
            </body></html>
        """.trimIndent()
    }
}
