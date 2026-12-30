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
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
internal class FilterQueue(json: String?, val device: String) {
    private val saved = json?.let { JSONObject(it) }?.takeIf { it.optString("device") == device }
        ?: JSONObject().put("device", device).put("pending", JSONArray())
    val pending: JSONArray get() = saved.getJSONArray("pending")
    val reason get() = FilterReason.entries.find { it.wire == saved.optString("reason") }
    override fun toString() = saved.toString()

    fun add(reason: FilterReason, vpn: Boolean, blocked: Boolean, recovery: String, at: Instant) {
        val n = saved.optLong("seq") + 1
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
    }

    companion object {
        fun allowed(device: String?, current: String?, visible: Boolean) =
            visible && device != null && device == current

        suspend fun deliver(rpc: suspend () -> String?, legacy: suspend () -> Boolean): Boolean =
            when (rpc()) {
                null -> true
                "http_404:PGRST202", "http_404" -> legacy()
                else -> false // réseau incertain : rejouer la même RPC, jamais une seconde écriture
            }
    }
}

/** Un seul ordre pour la veille et le service VPN, indépendant de leur destruction.
 * La persistance chiffrée ne doit pas attendre une réponse réseau. */
internal object FilterReports {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val observations = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private val sending = Mutex()

    init { scope.launch { for (save in observations) runCatching { save() } } }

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
                val q = FilterQueue(cache.reports, device)
                q.add(reason, state.tunnelUp, blocked, recovery, at)
                cache.reports = q.toString()
                true
            }
            if (added == true) scope.launch {
                runCatching {
                    sending.withLock {
                        val client = FilterClient(SupervisionStore(app))
                        while (allowed()) {
                            val row = FilterQueue(cache.reports, device).pending.optJSONObject(0) ?: break
                            if (!client.sendStatus(row, ::allowed)) break
                            Unenrollment.ifStillEnrolled(device) {
                                val q = FilterQueue(cache.reports, device)
                                if (q.pending.optJSONObject(0)?.getString("p_event") != row.getString("p_event"))
                                    return@ifStillEnrolled
                                q.pending.remove(0)
                                cache.reports = q.toString()
                            }
                        }
                    }
                }
            }
        }.isSuccess
    }
}
