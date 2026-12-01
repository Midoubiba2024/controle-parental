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
 *   1. filtrage désactivé              → Allow (passe-plat : on ne touche à rien)
 *   2. inviolables (connectivité, heure, notre serveur) → Allow
 *   3. hôte du « DNS privé » réglé sur le téléphone → Allow (le contournement est
 *      SIGNALÉ, pas transformé en panne d'Internet — voir BypassDetector)
 *   4. découverte / résolveurs chiffrés connus → Block(BYPASS)
 *   5. cible de réécriture             → Allow (une cible n'est JAMAIS réécrite)
 *   6. liste noire du parent           → Block(BLACKLIST)
 *   7. essentiels / liste blanche      → autorisé
 *      sinon « seulement les sites autorisés » → Block(WHITELIST_ONLY)
 *      sinon catégorie bloquée         → Block(CATEGORY)
 *   8. hôte AUTORISÉ qui est un moteur de recherche ou YouTube, et réglage
 *      correspondant actif             → Rewrite(cible)
 *   9. sinon                           → Allow
 *
 * Conséquences voulues : la réécriture ne s'applique qu'à un hôte par ailleurs
 * autorisé (en mode « seulement les sites autorisés », Google reste bloqué tant
 * qu'il n'est pas dans la liste blanche) ; autoriser Google ou YouTube dans la
 * liste blanche ne retire PAS la recherche sécurisée.
 */
class DnsFilterEngine(
    initial: FilterConfig,
    private val categories: CategoryLists = DomainLists.CATEGORIES,
) {

    @Volatile private var config: FilterConfig = initial
    @Volatile private var privateDnsHost: String? = null

    enum class BlockReason { BLACKLIST, CATEGORY, WHITELIST_ONLY, BYPASS }

    sealed interface Decision {
        /** Résolution normale (transférée au résolveur amont). */
        data object Allow : Decision
        /** Résolution bloquée. [category] n'est renseignée que pour [BlockReason.CATEGORY]. */
        data class Block(val category: String?, val reason: BlockReason) : Decision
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
            return Decision.Block(null, BlockReason.BYPASS)
        }
        if (host in DomainLists.REWRITE_TARGETS) return Decision.Allow

        if (cfg.block.matches(host)) return Decision.Block(null, BlockReason.BLACKLIST)

        // Les hôtes YouTube ne profitent pas de l'exception « essentiels »
        // (googleapis.com) : l'appli YouTube suit les mêmes règles que le site.
        val youtube = host in DomainLists.YOUTUBE_HOSTS
        val allowed = (!youtube && DomainLists.ESSENTIAL.matches(host)) || cfg.allow.matches(host)
        if (!allowed) {
            if (p.whitelistOnly) return Decision.Block(null, BlockReason.WHITELIST_ONLY)
            val cat = categories.categoryOf(host)
            if (cat != null && cat in p.blockedCategories) return Decision.Block(cat, BlockReason.CATEGORY)
        }

        if (p.safeSearch) DomainLists.SAFE_SEARCH_REWRITE[host]?.let { return Decision.Rewrite(it) }
        if (youtube) DomainLists.youtubeTarget(p.youtubeRestriction)?.let { return Decision.Rewrite(it) }
        return Decision.Allow
    }
}
