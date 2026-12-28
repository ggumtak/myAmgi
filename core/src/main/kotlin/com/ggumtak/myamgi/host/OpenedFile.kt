package com.ggumtak.myamgi.host

import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.InputStream
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

/**
 * A file another app opened with this one. It is copied into [HostApi.uploadDir] and told to the UI as
 * `open-file {path, name}`. The UI asks `import.file` how to continue, as for a picked file.
 */
class OpenedFile internal constructor(
    private val host: HostApi,
    private val usable: (File) -> Long = File::getUsableSpace,
    private val tellEveryMs: Long = 200
) {
    /** Not taken by the UI yet. A page that connects later (cold start, reload) gets it then. */
    @Volatile private var waiting: JsonObject? = null
    private val copies = AtomicInteger()
    private var last = 0
    private var offered = 0

    /** A copy runs or the UI has not taken the file: closing the app now would lose it. */
    val busy: Boolean get() = copies.get() > 0 || event() != null

    internal fun event(): JsonObject? = waiting?.takeIf { File(it.str("path").orEmpty()).isFile }

    /** The UI has seen [path]: it is classified, or no longer wanted. */
    @Synchronized
    internal fun taken(path: String) {
        if (waiting?.str("path") == path) waiting = null
    }

    /** Taken when the owner opens a file, so that the last one wins however slowly its app answers. */
    @Synchronized
    fun nextTurn(): Int = ++last

    /** Copies the file and tells the UI. [size] is what the other app claims, 0 or less if unknown. */
    fun receive(name: String, size: Long, turn: Int = nextTurn(), open: () -> InputStream?) {
        copies.incrementAndGet()
        try {
            copy(name, size, turn, open)
        } finally {
            copies.decrementAndGet()
        }
    }

    private fun copy(name: String, size: Long, turn: Int, open: () -> InputStream?) {
        val safeName = HostApi.safeFileName(File(name).name)
        val ext = safeName.substringAfterLast('.', "").lowercase(Locale.ROOT)
            .filter { it in 'a'..'z' || it in '0'..'9' }.take(10)
        // The share menu offers any file. Do not copy a film to refuse it afterwards.
        if (ext !in HostApi.IMPORTABLE) throw HostApi.unsupportedFile(safeName)
        host.uploadDir.mkdirs()
        runCatching { host.cleanTemp() }
        val target = File(
            host.uploadDir, "upload-${UUID.randomUUID().toString().take(12)}" + if (ext.isEmpty()) "" else ".$ext"
        )
        fun tell(phase: String, done: Long = 0) = host.events.publish(
            "progress", jsonOf("op" to "open-file", "phase" to phase, "text" to safeName, "transferred" to done, "total" to size.coerceAtLeast(0))
        )
        fun full(needed: Long) = HostError(507, "저장 공간이 부족해 파일을 앱으로 옮기지 못했습니다. ${amount(needed)}가 필요하지만 " +
            "현재 ${amount(usable(host.uploadDir))}만 남아 있으니 기기 공간을 비운 뒤 다시 시도해 주세요.", "open-space")
        try {
            tell("start")
            if (size > 0 && usable(host.uploadDir) - TransferSpace.RESERVE < size) throw full(size + TransferSpace.RESERVE)
            var done = 0L
            (open() ?: error("no stream")).use { input ->
                target.outputStream().use { out ->
                    val buffer = ByteArray(256 * 1024)
                    var told = System.nanoTime()
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        try {
                            out.write(buffer, 0, n)
                        } catch (e: java.io.IOException) {
                            if (usable(host.uploadDir) < TransferSpace.RESERVE) throw full(maxOf(size, done + n) + TransferSpace.RESERVE)
                            throw e
                        }
                        done += n
                        if (System.nanoTime() - told >= tellEveryMs * 1_000_000) {
                            told = System.nanoTime()
                            tell("running", done)
                        }
                    }
                }
            }
            val event = jsonOf("path" to target.absolutePath, "name" to safeName)
            // Only the file opened last is offered, whichever copy ends first.
            val dropped = synchronized(this) {
                if (turn < offered) event else waiting.also { waiting = event; offered = turn }
            }
            dropped?.str("path")?.let(host::discardUpload)
            tell("done", done)
            if (dropped !== event) host.events.publish("open-file", event)
        } catch (e: Exception) {
            target.delete()
            tell("error")
            if (e is HostError) throw e
            host.log.warn("opened file not copied: ${e.javaClass.simpleName}")
            throw HostError(400, "파일을 읽을 수 없거나 공유가 중단되어 옮기지 못했으니, 다시 열거나 '추가하기 > 파일 가져오기'를 이용해 주세요.", "open-read", e)
        }
    }

    private fun amount(bytes: Long): String {
        val mib = bytes.coerceAtLeast(0) / 1024.0 / 1024.0
        return if (mib >= 1024) String.format(Locale.ROOT, "%.1fGB", mib / 1024) else "${mib.toLong()}MB"
    }
}
