package fr.controleparental.child.filter

/**
 * LOT 13b — Ce que l'écran « Filtrage du web » dit à l'enfant, calculé d'après
 * la politique EFFECTIVE et ce que le code envoie réellement (pur, testé :
 * FilterDisclosureTest). Règle d'honnêteté : chaque ligne correspond à un envoi
 * réel de LocalDnsVpnService.record(), aucune promesse en plus ou en moins.
 */
object FilterDisclosure {

    enum class Seen {
        /** Nom des sites bloqués et heure (journal « blocked »). */
        BLOCKED_SITES,
        /** Moteur de recherche rendu plus sûr et heure (journal « rewritten »), jamais la recherche. */
        SEARCH_ENGINES,
        /** YouTube (site ou appli) rendu plus sûr et heure (journal « rewritten »), jamais les vidéos. */
        YOUTUBE,
        /** TOUS les sites (journal « allowed », réglage log_allowed). */
        ALL_SITES,
        /** État du filtrage (filter_status). Toujours. */
        FILTER_STATE,
    }

    /**
     * Ce que les parents voient. [policy] null : réglages pas encore reçus, on
     * décrit les valeurs par défaut (l'écran le dit et renvoie à « Mes données »).
     */
    fun parentsSee(policy: FilterPolicyData?): List<Seen> {
        val p = policy ?: FilterPolicyData.SAFE_DEFAULT
        val out = ArrayList<Seen>(5)
        // Filtrage en pause : rien n'est bloqué ni réécrit.
        if (p.enabled) out.add(Seen.BLOCKED_SITES)
        if (p.enabled && p.safeSearch) out.add(Seen.SEARCH_ENGINES)
        if (p.enabled && p.youtubeRestriction != "off") out.add(Seen.YOUTUBE)
        // Même en pause, le tunnel relaie et note les sites si ce réglage est coché.
        if (p.logAllowed) out.add(Seen.ALL_SITES)
        out.add(Seen.FILTER_STATE)
        return out
    }

    /**
     * Nombre de catégories cochées qui bloquent VRAIMENT quelque chose : une
     * catégorie sans liste de sites (armes, haine pour l'instant) n'est pas comptée.
     */
    fun effectiveBlockedCategories(policy: FilterPolicyData, lists: CategoryLists = DomainLists.CATEGORIES): Int =
        policy.blockedCategories.count { it in lists.populated }
}
