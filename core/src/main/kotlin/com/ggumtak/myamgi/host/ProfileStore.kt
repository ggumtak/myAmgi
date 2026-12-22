package com.ggumtak.myamgi.host

import com.ggumtak.myamgi.engine.AnkiEngine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.long
import java.io.File
import java.math.BigInteger
import java.util.UUID

private fun nonce() = UUID.randomUUID().toString().replace("-", "")

internal data class ActivitySummary(val count: Long, val latest: Long, val recent: Long)

/** Same rated revlog rows as the answer-button graph. Never open a second database handle. */
internal fun activitySummary(now: Long): ActivitySummary = AnkiEngine.withBackend("profile.activity") { backend ->
    val row = backend.fullQuery(
        """SELECT count(*), coalesce(max(id),0),
            count(CASE WHEN id > ${now - 86400000} AND id <= $now THEN 1 END)
            FROM revlog WHERE ease BETWEEN 1 AND 4 AND type IN (0,1,2,3)"""
    ).single() as JsonArray
    fun number(i: Int) = (row[i] as JsonPrimitive).long
    ActivitySummary(number(0), number(1), number(2))
}

/** A lease dies on a complete profile swap. A history boundary survives restarts and travels with a transfer. */
internal class ProfileStore(
    private val dir: File,
    private val prefs: Prefs,
    private val platform: Platform,
    private val activity: (Long) -> ActivitySummary = ::activitySummary
) {
    @Volatile var writingSnapshot = false
        private set

    // Both callers hold the profile monitor. Waiting for an activity read is safe.
    private inline fun snapshotWrite(write: () -> Unit) {
        writingSnapshot = true
        try { write() } finally { writingSnapshot = false }
    }

    private var epoch = nonce()
    private var observed: Long? = null
    private val install by lazy {
        val file = File(dir, "host/installation")
        file.takeIf { it.isFile }?.readText()?.takeIf { it.matches(Regex("[0-9a-f]{32}")) }
            ?: nonce().also { snapshotWrite { writeFileAtomically(file, it.toByteArray()) } }
    }

    private fun conflict(): Nothing = throw HostError(409,
        "저장된 기록이 바뀌었습니다. 다시 확인해 주세요.", "stale-profile")
    private fun invalid(): Nothing = throw HostError.badRequest(
        "저장된 기록을 확인할 수 없습니다. 원본을 보존했어요.", "invalid-profile")
    private fun history(all: JsonObject): JsonObject? {
        val h = all[ProfileLedger.HISTORY] ?: return null
        if (!ProfileLedger.validHistory(h)) invalid()
        return h as JsonObject
    }

    @Synchronized
    fun swapped() { epoch = nonce(); observed = null }

    /** Old archives lack a migration marker. Never replay an in-place migration grant on restore. */
    fun transferPatch(incoming: JsonObject, changes: JsonObject): JsonObject {
        if (ProfileLedger.KEY in incoming || ProfileLedger.HISTORY in incoming) return changes
        if (incoming.keys.none(ProfileLedger::protectedKey)) return changes
        val at = (incoming["room.wallet"] as? JsonObject)?.requireStr("at")
            ?: activity(System.currentTimeMillis()).count.toString()
        return JsonObject(changes + boundary(at, "0"))
    }

    private fun boundary(base: String?, credit: String) = jsonOf(
        ProfileLedger.HISTORY to jsonOf("token" to nonce(), "base" to base, "credit" to credit)
    )

    /** Reconcile an interrupted import once. Do not retry the import, or pay for imported history. */
    @Synchronized
    fun reconcile() {
        val before = history(prefs.all()) ?: return
        if (before["base"] != JsonNull) return
        val count = activity(System.currentTimeMillis()).count
        snapshotWrite { prefs.set(boundary(count.toString(), before.requireStr("credit"))) }
    }

    /** Serialize replacement against profile snapshots, including a server-directed full download.
     * Normal synchronization remains concurrent with the card APIs. */
    @Synchronized
    fun <T> replace(run: () -> T): T {
        reconcile()
        val all = prefs.all()
        val h = history(all)
        val previous = h?.long("base") ?: (all[ProfileLedger.KEY] as? JsonObject)?.long("at")
            ?: (all["room.wallet"] as? JsonObject)?.long("at")
        val current = activity(System.currentTimeMillis()).count
        val carry = Math.addExact(h?.long("credit") ?: 0L, (current - (previous ?: current)).coerceAtLeast(0L))
        prefs.set(boundary(null, carry.toString()))
        try {
            return run()
        } finally {
            // Also close the boundary on ordinary failures, before another review can start.
            // A killed process or a full disk leaves the pending marker for the next snapshot or start.
            // Never report a finished replacement as failed, or hide why one did fail.
            runCatching { reconcile() }
        }
    }

    @Synchronized
    fun snapshot(withActivity: Boolean): JsonObject {
        reconcile()
        val all = prefs.all()
        ProfileLedger.checkGroup(all)
        val now = System.currentTimeMillis()
        val summary = if (withActivity) runCatching { activity(now) }.getOrNull() else null
        if (withActivity) observed = summary?.count
        return jsonOf(
            "epoch" to epoch, "generation" to history(all)?.str("token"), "prefs" to all,
            "stamp" to listOf(install, platform.bootId(), platform.elapsedMs().toString(), now.toString()),
            "activity" to summary?.let { jsonOf("count" to it.count, "latest" to it.latest, "recent" to it.recent) }
        )
    }

    /** CAS applies to the protected group only. Unrelated settings can change between read and commit. */
    @Synchronized
    fun commit(request: JsonObject): JsonObject = synchronized(prefs) {
        val before = prefs.all()
        ProfileLedger.checkGroup(before)
        val h = history(before)
        if (request.str("epoch") != epoch || request["generation"] != (h?.get("token") ?: JsonNull)) conflict()
        val patch = request["patch"] as? JsonObject ?: invalid()
        if (patch.keys.any { !ProfileLedger.protectedKey(it) } || ProfileLedger.HISTORY in patch) invalid()
        val old = before[ProfileLedger.KEY] as? JsonObject
        val next = patch[ProfileLedger.KEY] as? JsonObject ?: invalid()
        if (old != null && !ProfileLedger.valid(old)) invalid()
        val rev = old?.requireStr("rev") ?: "0"
        if (request["rev"] != JsonPrimitive(rev)) conflict()
        if (next.str("rev") != (rev.toBigInteger() + BigInteger.ONE).toString() ||
            next["tx"] == old?.get("tx")) invalid()
        if (h != null && (h["base"] == JsonNull || !request.bool("reconcile", false))) conflict()
        val changes = if (h == null) patch else JsonObject(patch + (ProfileLedger.HISTORY to JsonNull))
        val after = JsonObject((before + changes).filterValues { it != JsonNull })
        val group = TransferPreferences.validate(JsonObject(after.filterKeys(ProfileLedger::protectedKey)))
        if (group.toString().toByteArray().size > 1000000) invalid()
        if (!ProfileLedger.advances(before, after, request.bool("reconcile", false), observed)) invalid()
        if (old == null) {
            val wallet = before["room.wallet"] as? JsonObject
            val coins = wallet?.long("coins") ?: 0L
            val earned = wallet?.long("earned") ?: 0L
            val anchor = wallet?.long("work") ?: 0L
            val owed = if ("room.goal" !in before && earned == 0L) Math.multiplyExact(anchor, 10L) else 0L
            if (next.str("anchor") != anchor.toString() || next.str("open") != (coins + owed).toString() ||
                next.str("prior") != ((earned + owed).toBigInteger() * ProfileLedger.unit).toString() ||
                next["gross"] != next["prior"] || next.str("spent") != "0") invalid()
        }
        prefs.set(changes)
    }
}
