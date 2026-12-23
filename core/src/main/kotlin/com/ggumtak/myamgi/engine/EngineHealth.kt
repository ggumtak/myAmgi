package com.ggumtak.myamgi.engine

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

data class EngineHealth(
    val activeOp: String? = null,
    val activeSinceMs: Long? = null,
    val queued: Int = 0,
    val waitMs: Long? = null,
    val execMs: Long? = null,
    val elapsedMs: Long? = null,
    internal val unsafe: Int = 0,
    internal val queuedSync: Int = 0
) {
    val busyWrite: Boolean get() = unsafe > 0
}

// noteFields.rows sends the slow aggregate reads as a query, including on older OTA pages.
// Keep all ambiguous commands unsafe. Never include the SQL or bindings in health or logs.
internal const val DB_READ = "runDbCommand.read"
internal fun measuredMethod(method: String, body: ByteArray): String {
    if (method != "runDbCommand" || body.size > 65536) return method
    return runCatching {
        val text = anki.generic.Json.parseFrom(body).json.toStringUtf8()
        val command = Json.parseToJsonElement(text) as? JsonObject ?: return method
        val sql = command["sql"] as? JsonPrimitive ?: return method
        if (command.size == 4 && command["kind"] == JsonPrimitive("query") &&
            command["args"] is JsonArray && command["first_row_only"] == JsonPrimitive(false) &&
            sql.isString && sql.content.trimStart().startsWith("select ", ignoreCase = true) &&
            ';' !in sql.content && '\u0000' !in sql.content && command.toString() == text
        ) DB_READ else method
    }.getOrDefault(method)
}

private val reads = setOf(
    DB_READ, "profile.activity",
    "schedTimingToday", "deckTree", "getCurrentDeck", "getPreferences", "getConfigJson",
    "getConfigBool", "getConfigString", "getAllConfig", "searchCards", "searchNotes",
    "getNotetypeNames", "getNotetype", "getDeckNames", "getDeck", "getCard", "getNote",
    "graphs", "congratsInfo", "getDeckConfigsForUpdate", "getSchedulingStates"
)

/** A host request can make multiple engine calls. Count outer spans once on its own worker. */
internal class RequestTiming {
    private var wait = 0L
    private var exec = 0L
    fun add(waitMs: Long, execMs: Long) { wait += waitMs; exec += execMs }
    fun header() = "wait;dur=$wait, exec;dur=$exec"
}

internal class EngineMonitor(
    private val lock: Any,
    private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    private val warn: (String) -> Unit
) {
    // Diagnostic sinks can block on disk or other locks. Never backpressure an engine caller.
    private val warnings = ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS, ArrayBlockingQueue(32),
        { task -> Thread(task, "engine-warnings").apply { isDaemon = true } },
        ThreadPoolExecutor.DiscardPolicy())

    private val state = AtomicReference(EngineHealth())
    private val request = ThreadLocal<RequestTiming>()

    fun health(): EngineHealth {
        val sample = state.get()
        return sample.copy(elapsedMs = sample.activeSinceMs?.let { (now() - it).coerceAtLeast(0) })
    }

    fun <T> request(block: (RequestTiming) -> T): T {
        val previous = request.get()
        val current = RequestTiming()
        request.set(current)
        return try { block(current) } finally {
            if (previous == null) request.remove() else request.set(previous)
        }
    }

    fun <T> measured(op: String, block: () -> T): T {
        val entered = now()
        val nested = Thread.holdsLock(lock)
        val queued = if (nested) 0 else 1
        val unsafe = if (op in reads) 0 else 1
        // A waiter cannot write until it owns the lock. Keep enclosing writes busy across nested reads.
        val sync = if (op == "ankiWebSyncCollection") queued else 0
        state.updateAndGet { it.copy(queued = it.queued + queued, queuedSync = it.queuedSync + sync) }
        var warning: String? = null
        try {
            return synchronized(lock) {
                val acquired = runCatching(now).getOrDefault(entered)
                val previous = state.getAndUpdate {
                    it.copy(activeOp = op, activeSinceMs = acquired, queued = it.queued - queued,
                        queuedSync = it.queuedSync - sync, unsafe = it.unsafe + unsafe)
                }
                try {
                    block()
                } finally {
                    val wait = acquired - entered
                    val exec = runCatching(now).getOrDefault(acquired) - acquired
                    state.updateAndGet {
                        it.copy(activeOp = previous.activeOp, activeSinceMs = previous.activeSinceMs,
                            unsafe = it.unsafe - unsafe, waitMs = wait, execMs = exec)
                    }
                    if (!nested) {
                        request.get()?.add(wait, exec)
                        if (wait > 1000 || wait + exec > 2000) warning = "$op wait=${wait}ms exec=${exec}ms"
                    }
                }
            }
        } finally {
            warning?.let { message ->
                runCatching { warnings.execute { runCatching { warn(message) } } }
            }
        }
    }
}
