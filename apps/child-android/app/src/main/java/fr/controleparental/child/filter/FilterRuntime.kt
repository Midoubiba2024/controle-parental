package fr.controleparental.child.filter

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 13b — État du filtrage partagé DANS LE PROCESSUS entre le service VPN, la
 * veille (FilterWatchdog) et l'écran de l'enfant. Rien ici ne quitte l'appareil.
 */
object FilterRuntime {

    /** Contournement constaté (DNS privé), null si aucun. */
    private val _bypass = MutableStateFlow<BypassDetector.Bypass?>(null)
    val bypass: StateFlow<BypassDetector.Bypass?> = _bypass

    /** Change à chaque nouveau site bloqué (l'écran se rafraîchit). */
    private val _blocksVersion = MutableStateFlow(0)
    val blocksVersion: StateFlow<Int> = _blocksVersion

    val recentBlocks = RecentBlocks()
    val notifyPolicy = BlockNotifyPolicy()
    val eventThrottle = EventThrottle()

    @Volatile private var owner: String? = null
    @Volatile private var dirty = false

    fun setBypass(b: BypassDetector.Bypass?) { _bypass.value = b }

    /**
     * Rattache l'état à l'enrôlement [deviceId] : tout ce qui venait d'un autre
     * appairage est oublié, puis les derniers sites bloqués sont relus du cache.
     */
    @Synchronized
    fun attach(deviceId: String, cache: FilterCache) {
        if (owner == deviceId) return
        reset()
        owner = deviceId
        recentBlocks.replaceAll(decode(cache.recentBlocksJson))
        _blocksVersion.value++
    }

    /** Désenrôlement / arrêt : rien de l'ancien enfant ne reste en mémoire. */
    @Synchronized
    fun reset() {
        owner = null
        dirty = false
        recentBlocks.clear()
        notifyPolicy.clear()
        eventThrottle.clear()
        _bypass.value = null
        _blocksVersion.value++
    }

    /**
     * Note un site bloqué. Vrai s'il est « demandable » (montré à l'enfant). Le site
     * retenu est celui sur lequel portera la demande d'accès (règle du parent qui
     * bloque, sinon domaine principal) : RecentBlocks.requestTarget.
     */
    fun recordBlock(host: String, block: DnsFilterEngine.Decision.Block, nowMs: Long): Boolean {
        if (!recentBlocks.record(host, block, nowMs)) return false
        dirty = true
        _blocksVersion.value++
        return true
    }

    /** Nouveaux sites bloqués depuis la dernière ouverture de l'écran par l'enfant. */
    val unseenBlocks: Int get() = recentBlocks.unseen

    /** L'enfant a ouvert l'écran « Filtrage du web ». */
    fun markBlocksSeen() { recentBlocks.markSeen() }

    /** Écrit les derniers sites bloqués dans le cache chiffré, s'ils ont changé. */
    @Synchronized
    fun persist(deviceId: String, cache: FilterCache) {
        if (!dirty || owner != deviceId) return
        dirty = false
        cache.recentBlocksJson = encode(recentBlocks.list())
    }

    fun encode(items: List<RecentBlocks.Entry>): String {
        val arr = JSONArray()
        for (e in items) {
            arr.put(JSONObject().put("site", e.site).put("reason", e.reason).put("category", e.category ?: JSONObject.NULL).put("at", e.atMs))
        }
        return arr.toString()
    }

    fun decode(json: String?): List<RecentBlocks.Entry> {
        if (json.isNullOrEmpty()) return emptyList()
        return runCatching {
            val arr = JSONArray(json)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                val site = o.optString("site").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                RecentBlocks.Entry(site, o.optString("reason"), o.optString("category").takeIf { it.isNotEmpty() && !o.isNull("category") }, o.optLong("at"))
            }
        }.getOrDefault(emptyList())
    }
}
