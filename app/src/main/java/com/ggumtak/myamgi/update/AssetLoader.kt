package com.ggumtak.myamgi.update

import android.content.Context
import java.io.InputStream
import java.io.File
import java.security.MessageDigest

/**
 * Loads web/JS/CSS assets with OTA override support:
 * if an OTA-updated copy exists under `filesDir/ota/<assetPath>` and is non-empty,
 * it takes precedence over the APK's bundled `assets/<assetPath>`.
 */
object AssetLoader {
    fun otaDir(context: Context): File =
        File(context.applicationContext.filesDir, "ota")

    fun otaFile(context: Context, assetPath: String): File {
        val cleanPath = sanitizeRelativePath(assetPath)
        val root = otaDir(context).canonicalFile
        val target = File(root, cleanPath).canonicalFile
        val rootPath = root.path
        val targetPath = target.path
        require(targetPath == rootPath || targetPath.startsWith(rootPath + File.separator)) {
            "Invalid OTA asset path: $assetPath"
        }
        return target
    }

    fun hasOtaFile(context: Context, assetPath: String): Boolean {
        val file = runCatching { otaFile(context, assetPath) }.getOrNull() ?: return false
        return file.isFile && file.length() > 0L
    }

    fun open(context: Context, assetPath: String): InputStream {
        val cleanPath = sanitizeRelativePath(assetPath)
        val overrideFile = runCatching { otaFile(context, cleanPath) }.getOrNull()
        if (overrideFile != null && overrideFile.isFile && overrideFile.length() > 0L) {
            return overrideFile.inputStream()
        }
        return context.applicationContext.assets.open(cleanPath)
    }

    fun readText(context: Context, assetPath: String): String =
        open(context, assetPath).bufferedReader(Charsets.UTF_8).use { it.readText() }

    fun sha256Hex(input: InputStream): String {
        val hasher = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            hasher.update(buffer, 0, count)
        }
        val digest = hasher.digest()
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(HEX_CHARS[(b.toInt() ushr 4) and 0x0F])
            sb.append(HEX_CHARS[b.toInt() and 0x0F])
        }
        return sb.toString()
    }

    private fun sanitizeRelativePath(assetPath: String): String =
        assetPath.trim().replace('\\', '/').trimStart('/')

    private val HEX_CHARS = "0123456789abcdef".toCharArray()
}
