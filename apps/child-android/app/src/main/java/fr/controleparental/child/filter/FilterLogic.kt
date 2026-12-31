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
    /**
     * LOT 23 — Tunnel arrêté exprès : plus aucun résolveur amont ne répond (ou le tunnel
     * ne peut plus être maintenu) alors qu'Internet marche ; le garder ferait un trou
     * noir DNS pour tout le téléphone. Le service réessaie de lui-même et le filtrage
     * repart dès que l'amont répond.
     */
    SUSPENDED_UPSTREAM,
    /** Tunnel coupé par un autre VPN (un seul VPN à la fois sur Android). */
    OTHER_VPN,
    /** Le tunnel ne tourne pas. */
    OFF;

    /** Le tunnel tourne (ACTIVE, PAUSED, BYPASSED). */
    val tunnelUp: Boolean get() = this == ACTIVE || this == PAUSED || this == BYPASSED

    /**
     * Valeur de filter_status.bypass_reason : BYPASSED et SUSPENDED_PRIVATE_DNS →
     * « private_dns » ; OTHER_VPN → « other_vpn » ; SUSPENDED_UPSTREAM →
     * « upstream_unreachable » (LOT 23) ; sinon null.
     */
    val serverBypassReason: String?
        get() = when (this) {
            BYPASSED, SUSPENDED_PRIVATE_DNS -> BypassDetector.REASON_PRIVATE_DNS
            OTHER_VPN -> REASON_OTHER_VPN
            SUSPENDED_UPSTREAM -> REASON_UPSTREAM_UNREACHABLE
            ACTIVE, PAUSED, OFF -> null
        }

    companion object {
        private const val REASON_OTHER_VPN = "other_vpn"
        /** LOT 23 — contrat partagé avec la console (lib/filterJournal.ts) ; aucune migration : texte libre validé par 0037. */
        const val REASON_UPSTREAM_UNREACHABLE = "upstream_unreachable"

        /**
         * [running] : tunnel établi. [desired] : le filtrage a été activé sur ce
         * téléphone (SupervisionStore.filterDesired) ; tunnel arrêté et jamais voulu →
         * OFF, sans autre détail. [paused] : le parent a désactivé le filtrage
         * (policy.enabled = false). Si [running] : [paused] → PAUSED (prime),
         * [bypass] non nul → BYPASSED, sinon ACTIVE. Sinon : [suspendedForPrivateDns]
         * → SUSPENDED_PRIVATE_DNS, [suspendedForUpstream] (LOT 23 : le service a suspendu
         * le filtrage faute d'amont, il réessaie seul) → SUSPENDED_UPSTREAM, [otherVpn] →
         * OTHER_VPN, sinon OFF.
         */
        fun of(
            running: Boolean,
            paused: Boolean,
            bypass: BypassDetector.Bypass?,
            suspendedForPrivateDns: Boolean,
            otherVpn: Boolean,
            desired: Boolean,
            suspendedForUpstream: Boolean = false,
        ): FilterState = when {
            // Filtrage jamais voulu sur ce téléphone : rien à signaler (pas « autre VPN »).
            !running && !desired -> OFF
            running && paused -> PAUSED
            running && bypass != null -> BYPASSED
            running -> ACTIVE
            suspendedForPrivateDns -> SUSPENDED_PRIVATE_DNS
            suspendedForUpstream -> SUSPENDED_UPSTREAM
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
         * bloque (liste noire), sinon l'hébergement de contenu public précis
         * (firebasestorage.googleapis.com…), sinon le site ([SiteName] :
         * « youtube.com » pour googlevideo.com). Jamais une entrée des essentiels.
         */
        fun requestTarget(host: String, block: DnsFilterEngine.Decision.Block): String =
            block.rule
                // Hébergement de contenu public : la demande porte sur CET hébergement,
                // jamais sur « googleapis.com » (essentiel : l'ouvrir ouvrirait tout).
                ?: DomainLists.USER_CONTENT_HOSTING.match(host)
                ?: SiteName.of(host)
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

/**
 * LOT 13b — Décisions de la veille du filtrage (FilterWatchdog), PURES.
 *
 * Règle absolue : ne JAMAIS appeler VpnService.prepare() (ni démarrer notre tunnel)
 * en arrière-plan quand un autre VPN est actif. Si notre appli a déjà le
 * consentement, Android remplace alors l'autre VPN sans aucun geste de l'enfant.
 */
object WatchdogPolicy {

    /** Essais de relance silencieuse par interruption. */
    const val MAX_SILENT_ATTEMPTS = 2

    enum class Resume {
        /** Rien à faire (pas suspendu, ou DNS privé strict toujours réglé). */
        NONE,
        /** Le filtrage n'est plus voulu : oublier la suspension. */
        CLEAR,
        /** Relancer le tunnel sans geste (si le consentement VPN existe encore). */
        TRY_SILENT,
        /** Demander à l'enfant de toucher « Réactiver ». */
        ASK_CHILD,
        /** Un autre VPN tourne : indiquer comment le déconnecter avant de réactiver. */
        ASK_CHILD_OTHER_VPN,
    }

    fun resume(suspended: Boolean, filterDesired: Boolean, bypass: BypassDetector.Bypass?, otherVpn: Boolean, attempts: Int): Resume = when {
        !suspended -> Resume.NONE
        !filterDesired -> Resume.CLEAR
        otherVpn -> Resume.ASK_CHILD_OTHER_VPN
        bypass != null -> Resume.NONE
        attempts < MAX_SILENT_ATTEMPTS -> Resume.TRY_SILENT
        else -> Resume.ASK_CHILD
    }

    /** Un démarrage automatique, y compris si Android a recréé le service lui-même. */
    fun restart(
        enrolled: Boolean, visible: Boolean, desired: Boolean, active: Boolean, revoked: Boolean,
        paused: Boolean, bypass: BypassDetector.Bypass?, otherVpn: Boolean, attempts: Int,
    ): Resume = when {
        !enrolled || !visible || active || revoked || paused -> Resume.NONE
        else -> resume(true, desired, bypass, otherVpn, attempts)
    }

    /** Un accord absent impose un geste. Ne préparer que la tentative effective. */
    fun consent(revoked: Boolean, otherVpn: Boolean, prepare: () -> Boolean): Resume = when {
        revoked || otherVpn -> Resume.NONE
        prepare() -> Resume.TRY_SILENT
        else -> Resume.ASK_CHILD
    }

    /** LOT 23 — Veille du tunnel réputée arrêtée au-delà de ce silence (3 passages manqués + marge). */
    const val MONITOR_STALE_MS = 60_000L
    /** LOT 23 — Au plus une relance de la veille du tunnel par minute. */
    const val HEAL_EVERY_MS = 60_000L

    /**
     * LOT 23 — Le service de filtrage est en vie, mais sa veille de vivacité ne passe
     * plus depuis [MONITOR_STALE_MS] ([lastTick], horloge depuis le démarrage) : la
     * relancer, au plus une fois par [HEAL_EVERY_MS] ([lastHeal] = 0 : jamais).
     */
    fun shouldHealMonitor(now: Long, lastTick: Long, lastHeal: Long): Boolean =
        now - lastTick >= MONITOR_STALE_MS && (lastHeal == 0L || now - lastHeal >= HEAL_EVERY_MS)

    /** Vrai seulement quand une relance sans geste est permise (jamais avec un autre VPN actif). */
    fun canResumeSilently(suspended: Boolean, filterDesired: Boolean, bypass: BypassDetector.Bypass?, otherVpn: Boolean, attempts: Int): Boolean =
        resume(suspended, filterDesired, bypass, otherVpn, attempts) == Resume.TRY_SILENT

    enum class Reactivation {
        NONE,
        /** Notification déjà affichée, accusé perdu : le renvoyer seul. */
        RETRY_ACK,
        /** Les alertes ne peuvent pas s'afficher : ni notification ni accusé. */
        CANNOT_ALERT,
        /** Afficher « Réactiver », puis accuser réception si Android l'a affichée. */
        SHOW,
    }

    /** Que faire d'une demande de réactivation du parent ([requestedAt], horloge du serveur) ? */
    fun reactivation(
        requestedAt: String?, lastHandled: String?, ackPending: String?,
        running: Boolean, paused: Boolean, canAlert: Boolean,
    ): Reactivation = when {
        requestedAt == null -> Reactivation.NONE
        ackPending == requestedAt -> Reactivation.RETRY_ACK
        !ReactivationRequest.isNew(requestedAt, lastHandled) -> Reactivation.NONE
        running || paused -> Reactivation.NONE
        !canAlert -> Reactivation.CANNOT_ALERT
        else -> Reactivation.SHOW
    }
}

/** Compteur d'essais de relance silencieuse, remis à zéro dès que le tunnel tourne (nouvel épisode). */
class ResumeAttempts {
    @Volatile var count = 0
        private set
    private var device: String? = null
    private var lastAttempt: Long? = null

    @Synchronized fun countFor(id: String): Int = if (device == id) count else 0

    /** Même budget pour la supervision, la veille, START_STICKY et le VPN permanent. */
    @Synchronized fun reserve(id: String, now: Long): Boolean {
        if (device != id) {
            device = id
            onTunnelRunning()
        }
        if (count >= WatchdogPolicy.MAX_SILENT_ATTEMPTS || lastAttempt?.let { now - it < RETRY_MS } == true) return false
        lastAttempt = now
        recordAttempt()
        return true
    }

    fun recordAttempt() { count++ }
    @Synchronized fun onTunnelRunning() { count = 0; lastAttempt = null }

    companion object { const val RETRY_MS = 30_000L }
}

/** Demandes d'accès à un site (C6). */
object BrowseRequestPolicy {
    /**
     * Demandes « browse » en attente au plus par enfant. DOIT rester égal à la
     * constante de la migration 0038 (app.requests_browse_guard), qui refuse au-delà
     * (HTTP 429) : l'écran le dit à l'enfant avant même d'essayer.
     */
    const val MAX_PENDING = 20

    /** [statuses] : statut le plus récent par site (FilterClient.browseRequestStatuses). */
    fun capReached(statuses: Map<String, String>): Boolean = statuses.values.count { it == "pending" } >= MAX_PENDING

    /** Résultat d'une demande d'accès, pour dire à l'enfant ce qui s'est vraiment passé. */
    enum class Result {
        /** Demande enregistrée. */
        SENT,
        /** Refusée par le serveur : demandes désactivées par le parent (HTTP 403). */
        FORBIDDEN,
        /** Trop de demandes en attente (HTTP 429, plafond de la migration 0038). */
        TOO_MANY,
        /** Refusée comme invalide (HTTP 400 : nom de site refusé). */
        REJECTED,
        /** Pas de réseau, serveur injoignable ou autre panne : réessayer plus tard. */
        NETWORK,
    }

    /** Code d'erreur de SupabaseClient (« http_403 »…) → résultat montré à l'enfant. */
    fun resultOf(errorCode: String): Result = when (errorCode) {
        "http_403" -> Result.FORBIDDEN
        "http_429" -> Result.TOO_MANY
        "http_400" -> Result.REJECTED
        else -> Result.NETWORK
    }
}
