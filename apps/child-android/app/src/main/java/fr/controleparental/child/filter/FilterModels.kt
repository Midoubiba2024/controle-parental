package fr.controleparental.child.filter

/**
 * LOT 4 — Modèles de la politique de FILTRAGE (sinkhole DNS local).
 *
 * LIGNE ROUGE anti-stalkerware : ces données ne pilotent QUE la résolution de
 * NOMS DE DOMAINE (allow/block/réécriture SafeSearch). Jamais de MITM, jamais de
 * déchiffrement TLS, jamais d'inspection de contenu ou de payload.
 */
data class FilterPolicyData(
    val enabled: Boolean,
    val agePreset: String,               // young_child | preteen | teen
    val blockedCategories: Set<String>,  // app.filter_category
    val safeSearch: Boolean,
    val youtubeRestriction: String,      // off | moderate | strict
    val whitelistOnly: Boolean,
    val askToBrowse: Boolean,
    val logAllowed: Boolean,
    val retentionDays: Int,
) {
    companion object {
        /**
         * Politique appliquée tant que le parent n'a rien enregistré. DOIT rester
         * identique aux valeurs par défaut de la table filter_policy (migration
         * 0015) et à ce que la console affiche avant le premier enregistrement
         * (lib/filter.ts, DEFAULT_POLICY).
         */
        val SAFE_DEFAULT = FilterPolicyData(
            enabled = true,
            agePreset = "young_child",
            blockedCategories = setOf("adult"),
            safeSearch = true,
            youtubeRestriction = "moderate",
            whitelistOnly = false,
            askToBrowse = false,
            logAllowed = false,
            retentionDays = 30,
        )
    }
}

/** Règle de liste explicite (C2). action = allow | block. */
data class FilterRuleData(val domain: String, val action: String)

/** Configuration complète appliquée par le résolveur : politique + listes du parent. */
data class FilterConfig(
    val policy: FilterPolicyData,
    val allow: DomainSet,   // liste blanche (domaines normalisés, adresses annexes comprises)
    val block: DomainSet,   // liste noire (idem)
    /**
     * Origine des domaines de la liste noire : domaine développé → règle du parent
     * qui l'a fait entrer (« googlevideo.com » → « youtube.com », adresse annexe). Un
     * domaine absent de la table est lui-même la règle.
     */
    val blockOrigins: Map<String, String> = emptyMap(),
    /** Sites que les parents ont autorisés « pour aujourd'hui seulement » (0099)… */
    val todayAllow: DomainSet = DomainSet.EMPTY,
    /** … jusqu'à cet instant (fin de la journée, heure du téléphone), même hors ligne. */
    val todayUntilMs: Long = 0L,
) {
    /** [host] est-il ouvert pour la journée ? Passe avant la liste noire et les catégories. */
    fun allowedToday(host: String, nowMs: Long): Boolean = nowMs < todayUntilMs && todayAllow.matches(host)

    /**
     * Règle du parent qui bloque [host] (normalisé), ou null s'il n'est pas sur la
     * liste noire. C'est le domaine de liste noire le plus précis qui couvre l'hôte,
     * ramené à la règle d'origine.
     */
    fun blockRule(host: String): String? = block.match(host)?.let { blockOrigins[it] ?: it }

    companion object {
        val EMPTY = FilterConfig(FilterPolicyData.SAFE_DEFAULT, DomainSet.EMPTY, DomainSet.EMPTY)

        /** Construit la configuration à partir des règles brutes du parent. */
        fun of(
            policy: FilterPolicyData,
            rules: List<FilterRuleData>,
            today: List<String> = emptyList(),
            todayUntilMs: Long = 0L,
        ): FilterConfig {
            val allow = ArrayList<String>()
            val block = ArrayList<String>()
            val origins = HashMap<String, String>()
            for (r in rules) {
                val d = DomainRules.normalizeRule(r.domain) ?: continue
                val target = when (r.action) { "allow" -> allow; "block" -> block; else -> continue }
                target.add(d)
                val companions = DomainLists.COMPANIONS[d].orEmpty()
                target.addAll(companions)
                if (target === block) {
                    // Une règle explicite prime sur une adresse annexe, quel que soit l'ordre.
                    origins[d] = d
                    for (c in companions) DomainRules.normalizeHost(c)?.let { origins.putIfAbsent(it, d) }
                }
            }
            val open = today.mapNotNull { DomainRules.normalizeRule(it) }.flatMap { listOf(it) + DomainLists.COMPANIONS[it].orEmpty() }
            return FilterConfig(policy, DomainSet.of(allow), DomainSet.of(block), origins, DomainSet.of(open), todayUntilMs)
        }
    }
}
