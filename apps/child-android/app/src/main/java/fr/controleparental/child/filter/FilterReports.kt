package fr.controleparental.child.filter

import android.content.Context
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.service.Unenrollment
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

internal enum class FilterReason(val wire: String, val label: Int) {
    ACTIVE("active", R.string.filter_state_active_title),
    UNKNOWN("unspecified", R.string.filter_reason_unknown),
    REVOKED("revoked", R.string.filter_reason_revoked),
    OTHER("other_vpn", R.string.filter_reason_other),
    PRIVATE("private_dns", R.string.filter_reason_private),
    UPSTREAM("upstream_unreachable", R.string.filter_reason_upstream),
    LOOP("unstable_loop", R.string.filter_reason_loop),
    PAUSE("parent_pause", R.string.filter_reason_pause),
    RESTART("restart", R.string.filter_reason_restart),
    UPDATE("update", R.string.filter_reason_update);

    companion object {
        fun of(state: FilterState, loop: Boolean = false) = when (state) {
            FilterState.ACTIVE -> ACTIVE
            FilterState.PAUSED -> PAUSE
            FilterState.SUSPENDED_PRIVATE_DNS, FilterState.BYPASSED -> PRIVATE
            FilterState.OTHER_VPN -> OTHER
            FilterState.SUSPENDED_UPSTREAM -> if (loop) LOOP else UPSTREAM
            FilterState.OFF -> UNKNOWN
        }
    }
}

/** Numéro indépendant de l'heure murale. Un échec garde le même identifiant au prochain essai. */
internal class FilterQueue(json: String?, val device: String, sequenceFloor: Long = 0) {
    // Une ligne abîmée ne doit pas faire échouer toutes les lectures suivantes.
    // Le compteur indépendant est conservé même si tout le JSON est illisible.
    private val saved = runCatching {
        val data = JSONObject(requireNotNull(json))
        require(data.getString("device") == device)
        val rows = data.getJSONArray("pending")
        val seq = data.getLong("seq")
        require(seq >= sequenceFloor && seq < Long.MAX_VALUE)
        var previous = 0L
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            require(row.getString("p_device") == device)
            val n = row.getLong("p_seq")
            require(n > previous && n <= seq)
            previous = n
            UUID.fromString(row.getString("p_event"))
            Instant.parse(row.getString("p_observed"))
            row.getString("p_reason")
            row.getBoolean("p_blocked")
            row.getBoolean("p_vpn")
        }
        data
    }.getOrNull() ?: JSONObject().put("device", device).put("pending", JSONArray()).put("seq", sequenceFloor)
    val sequence: Long get() = saved.getLong("seq")
    val pending: JSONArray get() = saved.getJSONArray("pending")
    val reason get() = FilterReason.entries.find { it.wire == saved.optString("reason") }
    override fun toString() = saved.toString()

    init { trim() }

    fun add(reason: FilterReason, vpn: Boolean, blocked: Boolean, recovery: String, at: Instant) {
        val n = sequence + 1
        // Ne pas faire remonter un historique périmé après une longue période hors ligne.
        // On garde le compteur même quand il ne reste plus rien à transmettre.
        val cutoff = at.minusSeconds(30L * 24 * 3600)
        while (pending.length() > 0 && Instant.parse(pending.getJSONObject(0).getString("p_observed")) < cutoff)
            pending.remove(0)
        val last = pending.optJSONObject(pending.length() - 1)
        if (last != null && last.getString("p_reason") == reason.wire &&
            last.getBoolean("p_blocked") == blocked && last.getBoolean("p_vpn") == vpn) return
        saved.put("seq", n)
        if (reason != FilterReason.UNKNOWN || this.reason !in listOf(FilterReason.REVOKED, FilterReason.RESTART, FilterReason.UPDATE))
            saved.put("reason", reason.wire)
        pending.put(JSONObject().put("p_device", device).put("p_event", UUID.randomUUID().toString())
            .put("p_seq", n).put("p_observed", at.toString()).put("p_vpn", vpn)
            .put("p_reason", reason.wire).put("p_blocked", blocked).put("p_recovery", recovery))
        trim()
    }

    private fun trim() {
        while (pending.length() > CAPACITY) {
            // Retirer le plus ancien épisode complet avec son retour. Si la panne
            // dure encore, garder son début et la dernière observation.
            val end = (0 until pending.length()).firstOrNull {
                pending.getJSONObject(it).getString("p_reason") == FilterReason.ACTIVE.wire
            }
            if (end == null || end == pending.length() - 1) pending.remove(1)
            else repeat(end + 1) { pending.remove(0) }
        }
    }

    companion object {
        const val CAPACITY = 200

        fun allowed(device: String?, current: String?, visible: Boolean) =
            visible && device != null && device == current

        // true = retirer la tête (acceptée ou définitivement refusée). Un 403
        // déclenche déjà la vérification de l’appairage dans SupabaseClient.
        // Ne pas insister sur une écriture interdite ni tenter le repli 530.
        fun rejected(code: String): Boolean =
            code.substringBefore(':') in setOf("http_400", "http_403", "22023", "42501")

        suspend fun deliver(rpc: suspend () -> String?, legacy: suspend () -> Boolean): Boolean =
            when (val error = rpc()) {
                null -> true
                "http_404:PGRST202", "http_404" -> legacy()
                else -> rejected(error) // réseau, 401, 408, 429 et 5xx restent en attente
            }
    }
}

/** Un seul ordre pour la veille et le service VPN, indépendant de leur destruction.
 * La persistance chiffrée ne doit pas attendre une réponse réseau. */
internal object FilterReports {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    // Borner aussi l’attente avant écriture. Pour le réseau, un seul réveil
    // suffit : chaque passage vide toute la file persistée de cet appairage.
    private val observations = Channel<suspend () -> Unit>(FilterQueue.CAPACITY, BufferOverflow.DROP_OLDEST)
    private val sends = Channel<suspend () -> Unit>(Channel.CONFLATED)

    init {
        scope.launch { for (save in observations) runCatching { save() } }
        scope.launch { for (send in sends) runCatching { send() } }
    }

    internal suspend fun drain(cache: FilterCache, device: String, allowed: () -> Boolean,
                               send: suspend (JSONObject) -> Boolean) {
        while (allowed()) {
            val row = cache.loadReports(device).pending.optJSONObject(0) ?: break
            if (!send(row)) break
            Unenrollment.ifStillEnrolled(device) {
                val q = cache.loadReports(device)
                // Une purge de capacité a pu enlever la tête pendant l’envoi.
                if (q.pending.optJSONObject(0)?.getString("p_event") != row.getString("p_event"))
                    return@ifStillEnrolled
                q.pending.remove(0)
                cache.saveReports(q)
            }
        }
    }

    fun observe(context: Context, device: String?, state: FilterState,
                reason: FilterReason = FilterReason.of(state), recovery: String = "unknown"): Boolean {
        val app = context.applicationContext
        fun allowed() = FilterQueue.allowed(device, SupervisionStore.current.value?.deviceId,
            SupervisionService.supervisionVisible(app, fresh = true))
        if (device == null || !allowed()) return false
        val at = Instant.now()
        val blocked = !FilterNotifications.canAlert(app)
        return observations.trySend {
            val cache = FilterCache(app)
            val added = Unenrollment.ifStillEnrolled(device) {
                if (!allowed()) return@ifStillEnrolled false
                val q = cache.loadReports(device)
                q.add(reason, state.tunnelUp, blocked, recovery, at)
                cache.saveReports(q)
                true
            }
            if (added == true) sends.trySend {
                val client = FilterClient(SupervisionStore(app))
                drain(cache, device, ::allowed) { client.sendStatus(it, ::allowed) }
            }
        }.isSuccess
    }
}
