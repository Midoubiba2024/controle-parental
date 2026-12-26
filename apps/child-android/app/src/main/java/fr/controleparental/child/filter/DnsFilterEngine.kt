package fr.controleparental.child.filter

/**
 * LOT 4 / 13b — Moteur de décision de FILTRAGE DNS, PUR et testé en JVM
 * (DnsFilterEngineTest). À partir d'un nom d'hôte et de la configuration,
 * décide : autoriser / bloquer / réécrire (recherche sécurisée).
 *
 * LIGNE ROUGE : la décision porte UNIQUEMENT sur le nom de domaine. Aucun contenu
 * n'est inspecté.
 *
 * Ordre de décision :
 *   1. filtrage désactivé              → Allow (passe-plat : aucune réécriture)
 *   2. inviolables (connectivité, heure, notre serveur) → Allow
 *   3. hôte du « DNS privé » réglé sur le téléphone → Allow (le contournement est
 *      SIGNALÉ, pas transformé en panne d'Internet — voir BypassDetector)
 *   4. découverte / résolveurs chiffrés connus → Block(BYPASS, silencieux)
 *      (site autorisé par les parents pour la journée : 5 et 6 ne s'appliquent pas)
 *   5. liste noire du parent           → Block(BLACKLIST, rule = règle du parent)
 *   6. autorisé = (essentiel, sauf hôte YouTube réécrit et hébergement de contenu
 *      public) ou liste blanche ; sinon
 *        « seulement les sites autorisés » → Block(WHITELIST_ONLY)
 *        catégorie cochée               → Block(CATEGORY)
 *   7. hôte resté autorisé qui est un moteur de recherche ou YouTube, et réglage
 *      correspondant actif             → Rewrite(cible)
 *   8. sinon                           → Allow
 *
 * Une CIBLE de réécriture demandée directement (safe.duckduckgo.com,
 * forcesafesearch.google.com…) suit ces mêmes règles : bloquer duckduckgo.com
 * bloque aussi safe.duckduckgo.com, et le mode « seulement les sites autorisés »
 * la bloque tant que le moteur n'est pas dans la liste blanche. La réécriture
 * marche quand même : DnsResolverCore résout la cible auprès du résolveur amont
 * SANS repasser par decide(). Une cible n'est jamais réécrite (aucune n'est une
 * clé de réécriture).
 *
 * Blocage SILENCIEUX ([Decision.Block.silent]) : adresse technique, jamais montrée
 * à l'enfant ni notifiée — résolveurs chiffrés, et tout hôte d'une catégorie de
 * [DomainLists.SILENT_CATEGORIES] (publicité, logiciels malveillants) QUEL QUE
 * SOIT le motif du blocage.
 *
 * Conséquences voulues : la réécriture ne s'applique qu'à un hôte par ailleurs
 * autorisé (en mode « seulement les sites autorisés », Google reste bloqué tant
 * qu'il n'est pas dans la liste blanche) ; autoriser Google ou YouTube dans la
 * liste blanche ne retire PAS la recherche sécurisée.
 */
class DnsFilterEngine(
    initial: FilterConfig,
    private val categories: CategoryLists = DomainLists.CATEGORIES,
    private val clock: () -> Long = System::currentTimeMillis,
) {

    @Volatile private var config: FilterConfig = initial
    @Volatile private var privateDnsHost: String? = null

    enum class BlockReason { BLACKLIST, CATEGORY, WHITELIST_ONLY, BYPASS }

    sealed interface Decision {
        /** Résolution normale (transférée au résolveur amont). */
        data object Allow : Decision

        /** Résolution bloquée. */
        data class Block(
            /** Catégorie, seulement pour [BlockReason.CATEGORY]. */
            val category: String?,
            val reason: BlockReason,
            /**
             * [BlockReason.BLACKLIST] : domaine de la RÈGLE du parent qui bloque
             * (« youtube.com » pour googlevideo.com bloqué par les adresses annexes de
             * youtube.com ; « exemple.fr » pour pub.exemple.fr). Null sinon.
             */
            val rule: String? = null,
            /** Adresse technique : jamais montrée à l'enfant ni notifiée. */
            val silent: Boolean = false,
        ) : Decision

        /** Réécriture : on répond les adresses de [target] sous le nom demandé. */
        data class Rewrite(val target: String) : Decision
    }

    fun update(newConfig: FilterConfig) { config = newConfig }

    /** Hôte du « DNS privé » strict réglé sur le téléphone (null si aucun). */
    fun setPrivateDnsHost(host: String?) {
        privateDnsHost = host?.let { DomainRules.normalizeHost(it) }
    }

    fun decide(rawHost: String): Decision {
        val host = rawHost.trim().lowercase().trimEnd('.')
        if (host.isEmpty()) return Decision.Allow

        val cfg = config
        val p = cfg.policy
        if (!p.enabled) return Decision.Allow
        if (DomainLists.INVIOLABLE.matches(host)) return Decision.Allow
        if (host == privateDnsHost) return Decision.Allow
        if (DomainLists.DISCOVERY.matches(host) || DomainLists.ENCRYPTED_RESOLVERS.matches(host)) {
            return Decision.Block(null, BlockReason.BYPASS, silent = true)
        }

        val today = cfg.allowedToday(host, clock())
        if (!today) cfg.blockRule(host)?.let { rule ->
            return Decision.Block(null, BlockReason.BLACKLIST, rule, silent = isSilent(categories.categoryOf(host)))
        }

        // Les hôtes YouTube réécrits ne profitent pas de l'exception « essentiels »
        // (googleapis.com) : l'appli YouTube suit les mêmes règles que le site. Les
        // hébergements de contenu public non plus : ce sont des sites comme les autres.
        val youtube = host in DomainLists.YOUTUBE_HOSTS
        val essential = !youtube && !DomainLists.USER_CONTENT_HOSTING.matches(host) && DomainLists.ESSENTIAL.matches(host)
        val allowed = today || essential || cfg.allow.matches(host)
        if (!allowed) {
            val cat = categories.categoryOf(host)
            if (p.whitelistOnly) return Decision.Block(null, BlockReason.WHITELIST_ONLY, silent = isSilent(cat))
            if (cat != null && cat in p.blockedCategories) return Decision.Block(cat, BlockReason.CATEGORY, silent = isSilent(cat))
        }

        if (p.safeSearch) DomainLists.SAFE_SEARCH_REWRITE[host]?.let { return Decision.Rewrite(it) }
        if (youtube) DomainLists.youtubeTarget(p.youtubeRestriction)?.let { return Decision.Rewrite(it) }
        return Decision.Allow
    }

    private fun isSilent(category: String?): Boolean = category in DomainLists.SILENT_CATEGORIES
}
