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
    /** Le tunnel tourne, mais le parent a désactivé le filtrage (policy.enabled = false). */
    PAUSED,
    /** Le tunnel tourne mais les requêtes lui échappent (DNS privé). */
    BYPASSED,
    /** Tunnel arrêté exprès : un « DNS privé » strict ferait échouer toute résolution. */
    SUSPENDED_PRIVATE_DNS,
    /** Tunnel coupé par un autre VPN (un seul VPN à la fois sur Android). */
    OTHER_VPN,
    /** Le tunnel ne tourne pas. */
    OFF;

    /** Le tunnel tourne (ACTIVE, PAUSED, BYPASSED). */
    val tunnelUp: Boolean get() = this == ACTIVE || this == PAUSED || this == BYPASSED

    /**
     * Valeur de filter_status.bypass_reason : BYPASSED et SUSPENDED_PRIVATE_DNS →
     * « private_dns » ; OTHER_VPN → « other_vpn » ; sinon null.
     */
    val serverBypassReason: String?
        get() = when (this) {
            BYPASSED, SUSPENDED_PRIVATE_DNS -> BypassDetector.REASON_PRIVATE_DNS
            OTHER_VPN -> REASON_OTHER_VPN
            ACTIVE, PAUSED, OFF -> null
        }

    companion object {
        private const val REASON_OTHER_VPN = "other_vpn"

        /**
         * [running] : tunnel établi. [paused] : le parent a désactivé le filtrage
         * (policy.enabled = false). Si [running] : [paused] → PAUSED (prime),
         * [bypass] non nul → BYPASSED, sinon ACTIVE. Sinon : [suspendedForPrivateDns]
         * → SUSPENDED_PRIVATE_DNS, [otherVpn] → OTHER_VPN, sinon OFF.
         */
        fun of(
            running: Boolean,
            paused: Boolean,
            bypass: BypassDetector.Bypass?,
            suspendedForPrivateDns: Boolean,
            otherVpn: Boolean,
        ): FilterState = when {
            running && paused -> PAUSED
            running && bypass != null -> BYPASSED
            running -> ACTIVE
            suspendedForPrivateDns -> SUSPENDED_PRIVATE_DNS
            otherVpn -> OTHER_VPN
            else -> OFF
        }
    }
}

/**
 * « DNS privé » strict et tunnel : quand le téléphone chiffre ses requêtes vers un
 * fournisseur, garder le tunnel ne filtre rien et peut faire échouer toute
 * résolution. On le suspend alors (état SUSPENDED_PRIVATE_DNS, signalé), SAUF si
 * le réglage « Bloquer les connexions sans VPN » est actif : arrêter le tunnel
 * couperait alors tout Internet.
 */
object PrivateDnsPolicy {
    fun shouldSuspend(bypass: BypassDetector.Bypass?, lockdown: Boolean): Boolean =
        bypass?.reason == BypassDetector.REASON_PRIVATE_DNS && !lockdown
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
 *   * rien pour les blocages techniques (blocage « silencieux » : publicité,
 *     logiciels malveillants, quel que soit le motif ; résolveurs chiffrés) : ce
 *     ne sont pas des sites que l'enfant a voulu ouvrir ;
 *   * un même site : au plus une fois toutes les [perSiteMs] ;
 *   * tous sites confondus : au plus une alerte toutes les [globalMs].
 * [site] est la cible de la demande ([RecentBlocks.requestTarget]).
 */
class BlockNotifyPolicy(
    private val globalMs: Long = 10 * 60_000L,
    private val perSiteMs: Long = 6 * 60 * 60_000L,
) {
    private var lastAlert = Long.MIN_VALUE
    private val perSite = HashMap<String, Long>()

    @Synchronized
    fun shouldNotify(site: String, block: DnsFilterEngine.Decision.Block, askToBrowse: Boolean, nowMs: Long): Boolean {
        if (!askToBrowse || !isRequestable(block)) return false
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
        /** Un blocage pour lequel « Demander l'accès » a un sens : ni silencieux, ni un contournement. */
        fun isRequestable(block: DnsFilterEngine.Decision.Block): Boolean =
            !block.silent && block.reason != DnsFilterEngine.BlockReason.BYPASS
    }
}

/**
 * Derniers SITES bloqués, pour l'écran de filtrage de l'enfant (« Demander
 * l'accès »). Regroupés sous la cible de la demande ([requestTarget] : règle du
 * parent, sinon domaine principal), le plus récent d'abord, bornés. Reste sur
 * l'appareil : ce n'est pas un journal envoyé au parent.
 */
class RecentBlocks(private val max: Int = 30) {

    data class Entry(val site: String, val reason: String, val category: String?, val atMs: Long)

    private val entries = LinkedHashMap<String, Entry>()
    /** Sites entrés dans la liste depuis le dernier [markSeen] (toujours ⊂ entries). */
    private val fresh = HashSet<String>()

    /**
     * Enregistre le blocage sous [requestTarget]. Faux (rien n'est noté) si le
     * blocage n'est pas demandable ; vrai sinon.
     */
    @Synchronized
    fun record(host: String, block: DnsFilterEngine.Decision.Block, nowMs: Long): Boolean {
        if (!BlockNotifyPolicy.isRequestable(block)) return false
        val site = requestTarget(host, block)
        if (site.isEmpty()) return false
        if (entries.remove(site) == null) fresh.add(site)
        entries[site] = Entry(site, block.reason.name, block.category, nowMs)
        while (entries.size > max) fresh.remove(entries.keys.first().also { entries.remove(it) })
        return true
    }

    /**
     * Nombre de sites devenus NOUVEAUX dans la liste (absents jusque-là) depuis le
     * dernier [markSeen], parmi ceux qui y sont encore.
     */
    val unseen: Int @Synchronized get() = fresh.size

    /** L'enfant a vu la liste. */
    @Synchronized fun markSeen() { fresh.clear() }

    @Synchronized fun list(): List<Entry> = entries.values.sortedByDescending { it.atMs }

    /** Restauration (après redémarrage) : une liste restaurée n'est pas « nouvelle ». */
    @Synchronized
    fun replaceAll(items: List<Entry>) {
        entries.clear()
        for (e in items.sortedBy { it.atMs }.takeLast(max)) entries[e.site] = e
        fresh.retainAll(entries.keys)
    }

    @Synchronized fun clear() { entries.clear(); fresh.clear() }

    companion object {
        /**
         * Ce que l'enfant demande au parent d'autoriser : la RÈGLE du parent qui
         * bloque (liste noire), sinon le site ([SiteName] : « youtube.com » pour
         * googlevideo.com).
         */
        fun requestTarget(host: String, block: DnsFilterEngine.Decision.Block): String =
            block.rule ?: SiteName.of(host)
    }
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
