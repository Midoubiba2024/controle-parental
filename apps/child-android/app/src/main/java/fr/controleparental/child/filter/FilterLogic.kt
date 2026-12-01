package fr.controleparental.child.filter

/**
 * LOT 13b — Petites logiques PURES du filtrage (testées en JVM : FilterLogicTest).
 * Aucune dépendance Android : le service leur fournit des faits, elles décident.
 */

/**
 * Contournement du filtre par le réglage Android « DNS privé » (DNS sur TLS).
 *
 * Quand il est réglé sur un fournisseur (mode « strict »), le téléphone envoie
 * ses requêtes DNS chiffrées directement à ce fournisseur : elles ne passent plus
 * par le résolveur local, le filtre ne voit plus rien. Le mode « automatique »
 * n'est PAS un contournement : notre résolveur ne parle pas TLS, Android revient
 * alors au DNS classique, donc au filtre.
 */
object BypassDetector {

    const val REASON_PRIVATE_DNS = "private_dns"

    /** Faits relevés sur le téléphone (ConnectivityManager / Settings). */
    data class Facts(
        /** Nom du fournisseur « DNS privé » vu sur un réseau (mode strict), sinon null. */
        val privateDnsServerName: String?,
        /** Le réseau de NOTRE tunnel utilise réellement le DNS chiffré. */
        val vpnPrivateDnsActive: Boolean,
        /** Réglage global private_dns_mode (« off », « opportunistic », « hostname ») s'il est lisible. */
        val settingMode: String?,
        /** Réglage global private_dns_specifier (nom du fournisseur) s'il est lisible. */
        val settingHost: String?,
    )

    data class Bypass(val reason: String, val host: String?)

    fun evaluate(f: Facts): Bypass? {
        val host = (f.privateDnsServerName ?: f.settingHost.takeIf { f.settingMode == "hostname" })
            ?.trim()?.lowercase()?.trimEnd('.')?.takeIf { it.isNotEmpty() }
        return when {
            host != null -> Bypass(REASON_PRIVATE_DNS, host)
            f.settingMode == "hostname" || f.vpnPrivateDnsActive -> Bypass(REASON_PRIVATE_DNS, null)
            else -> null
        }
    }
}

/** État du filtrage, tel qu'il est montré à l'enfant et remonté au parent. */
enum class FilterState {
    /** Le tunnel tourne et rien ne le contourne. */
    ACTIVE,
    /** Le tunnel tourne mais les requêtes lui échappent (DNS privé). */
    BYPASSED,
    /** Le tunnel ne tourne pas. */
    OFF;

    companion object {
        fun of(running: Boolean, bypass: BypassDetector.Bypass?): FilterState = when {
            !running -> OFF
            bypass != null -> BYPASSED
            else -> ACTIVE
        }
    }
}

/**
 * Minimisation du journal : un même site, pour une même action, n'est noté
 * qu'UNE fois par fenêtre (les applis répètent la même requête des dizaines de
 * fois par minute ; le parent n'a besoin que de « ce site, ce jour-là »).
 */
class EventThrottle(private val windowMs: Long = 10 * 60_000L, private val maxEntries: Int = 2_000) {
    private val last = HashMap<String, Long>()

    @Synchronized
    fun shouldLog(host: String, action: String, nowMs: Long): Boolean {
        val key = "$action/$host"
        val prev = last[key]
        if (prev != null && nowMs - prev in 0 until windowMs) return false
        if (last.size >= maxEntries) last.entries.removeAll { nowMs - it.value !in 0 until windowMs }
        if (last.size >= maxEntries) last.clear()
        last[key] = nowMs
        return true
    }

    @Synchronized fun clear() { last.clear() }
}

/**
 * Notification « Site bloqué — demander l'accès ? » : regroupée et LIMITÉE en
 * fréquence. Décide seulement SI l'on (re)notifie ; ne conserve aucun contenu.
 *   * rien si le parent n'a pas autorisé les demandes d'accès ;
 *   * rien pour les blocages techniques (publicité, logiciels malveillants,
 *     résolveurs chiffrés) : ce ne sont pas des sites que l'enfant a voulu ouvrir ;
 *   * un même site : au plus une fois toutes les [perSiteMs] ;
 *   * tous sites confondus : au plus une alerte toutes les [globalMs].
 */
class BlockNotifyPolicy(
    private val globalMs: Long = 10 * 60_000L,
    private val perSiteMs: Long = 6 * 60 * 60_000L,
) {
    private var lastAlert = Long.MIN_VALUE
    private val perSite = HashMap<String, Long>()

    @Synchronized
    fun shouldNotify(
        site: String, reason: DnsFilterEngine.BlockReason, category: String?,
        askToBrowse: Boolean, nowMs: Long,
    ): Boolean {
        if (!askToBrowse || !isRequestable(reason, category)) return false
        val prev = perSite[site]
        if (prev != null && nowMs - prev in 0 until perSiteMs) return false
        if (lastAlert != Long.MIN_VALUE && nowMs - lastAlert in 0 until globalMs) return false
        if (perSite.size >= 500) perSite.clear()
        perSite[site] = nowMs
        lastAlert = nowMs
        return true
    }

    @Synchronized fun clear() { perSite.clear(); lastAlert = Long.MIN_VALUE }

    companion object {
        /** Un blocage pour lequel « Demander l'accès » a un sens. */
        fun isRequestable(reason: DnsFilterEngine.BlockReason, category: String?): Boolean = when (reason) {
            DnsFilterEngine.BlockReason.BYPASS -> false
            DnsFilterEngine.BlockReason.CATEGORY -> category !in DomainLists.SILENT_CATEGORIES
            DnsFilterEngine.BlockReason.BLACKLIST, DnsFilterEngine.BlockReason.WHITELIST_ONLY -> true
        }
    }
}

/**
 * Derniers SITES bloqués, pour l'écran de filtrage de l'enfant (« Demander
 * l'accès »). Regroupés par domaine principal, le plus récent d'abord, bornés.
 * Reste sur l'appareil : ce n'est pas un journal envoyé au parent.
 */
class RecentBlocks(private val max: Int = 30) {

    data class Entry(val site: String, val reason: String, val category: String?, val atMs: Long)

    private val entries = LinkedHashMap<String, Entry>()

    @Synchronized
    fun record(host: String, reason: DnsFilterEngine.BlockReason, category: String?, nowMs: Long): Boolean {
        if (!BlockNotifyPolicy.isRequestable(reason, category)) return false
        val site = SiteName.of(host)
        if (site.isEmpty()) return false
        entries.remove(site)
        entries[site] = Entry(site, reason.name, category, nowMs)
        while (entries.size > max) entries.remove(entries.keys.first())
        return true
    }

    @Synchronized fun list(): List<Entry> = entries.values.sortedByDescending { it.atMs }

    @Synchronized
    fun replaceAll(items: List<Entry>) {
        entries.clear()
        for (e in items.sortedBy { it.atMs }.takeLast(max)) entries[e.site] = e
    }

    @Synchronized fun clear() { entries.clear() }
}

/**
 * Demande de réactivation envoyée par le parent (filter_status.
 * reactivation_requested_at) : faut-il afficher la notification « Réactiver » ?
 * Oui si la demande est plus récente que la dernière déjà affichée.
 */
object ReactivationRequest {
    fun isNew(requestedAtIso: String?, lastHandledIso: String?): Boolean {
        val req = parse(requestedAtIso) ?: return false
        val done = parse(lastHandledIso) ?: return true
        return req.isAfter(done)
    }

    private fun parse(iso: String?): java.time.Instant? =
        if (iso.isNullOrBlank()) null
        else runCatching { java.time.OffsetDateTime.parse(iso).toInstant() }
            .recoverCatching { java.time.Instant.parse(iso) }.getOrNull()
}
