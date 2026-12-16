package com.ggumtak.myamgi.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.io.InputStream

/**
 * The myAmgi UI bundle: an OTA directory (used only when its `ui-version.json` is valid, newer than the
 * built-in bundle's, does not need a newer native shell, and it has `index.html`) layered over the
 * built-in bundle. Android checks the flavor on every newly discovered OTA, including caches from older APKs.
 *
 * `ui-version.json` = `{"version": "<dotted numbers>" | <number>, "minBuild": <native build>, "flavor": "pro" | "comet"}` at the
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
    private val flavor: String? = null
) {
    private data class OtaState(val exists: Boolean, val stamp: Long, val active: Boolean, val version: String?)

    private val otaSource = otaDir?.let { DirAssetSource(it) }

    @Volatile
    private var otaCache: OtaState? = null

    val builtInVersion: String? by lazy { builtIn.open(VERSION_FILE)?.use { parseVersion(it) } }

    private fun resolveOta(): OtaState {
        val dir = otaDir ?: return INACTIVE_OTA
        val vf = File(dir, VERSION_FILE)
        val indexFile = File(dir, "index.html")
        val exists = vf.isFile && indexFile.isFile
        if (!exists) {
            otaCache?.let { if (!it.exists) return it }
            otaCache = INACTIVE_OTA
            return INACTIVE_OTA
        }
        val stamp = vf.lastModified() xor (vf.length() * 31L) xor (indexFile.lastModified() * 17L)
        otaCache?.let { if (it.exists && it.stamp == stamp) return it }
        val parsed = runCatching {
            val obj = Json.parseToJsonElement(vf.readText(Charsets.UTF_8)).jsonObject
            if (flavor != null && !matchesFlavor(obj, flavor)) return@runCatching null
            extractVersion(obj) to extractMinBuild(obj)
        }.getOrNull()
        val ota = parsed?.first
        val minBuild = parsed?.second ?: Int.MAX_VALUE
        val active = ota != null && minBuild <= nativeBuild &&
            (builtInVersion == null || compareVersions(ota, builtInVersion!!) > 0)
        val state = OtaState(exists = true, stamp = stamp, active = active, version = if (active) ota else null)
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
        if (otaActive()) otaSource?.open(path)?.let { return it }
        return builtIn.open(path)
    }

    companion object {
        const val VERSION_FILE = "ui-version.json"

        private val INACTIVE_OTA = OtaState(exists = false, stamp = -1L, active = false, version = null)
        private val NON_DIGITS = Regex("\\D+")

        /** Only Pro can reuse an unlabelled, pre-split cache. Never infer Comet from a version number. */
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
